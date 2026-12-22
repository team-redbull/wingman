"""Importing other networks over the metrics bridge, into memory (ADR-0081).

Each run reads every configured network's series, decodes the newest
generation, and keeps it only when it passes the checks
(``domain.handoff.checks``): a refused export, a read error or anything
unexpected is recorded in the network's status and the copy held stays as it
was; one network's failure never stops another. The copy lives in this
process only (Wingman has no database, and another network's state does not
belong in this network's GitLab): after a restart the first import fills it,
and until then the network is not imported yet.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace

from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.application.network_view import NetworkView
from wingman_day1.domain.errors import NetworkNotImportedError, ResourceNotFoundError
from wingman_day1.domain.handoff.checks import ImportRefusedError, judge, merged, overdue
from wingman_day1.domain.handoff.content import NetworkCopy
from wingman_day1.domain.handoff.decode import HandoffError, decode
from wingman_day1.domain.handoff.families import FAMILIES, PREFIX
from wingman_day1.domain.handoff.sources import ImportMode, ImportReadError, ImportSource
from wingman_day1.ports.networks import SeriesReader

logger = logging.getLogger(__name__)

type ReaderFor = Callable[[ImportSource], SeriesReader]
type ViewOf = Callable[[str, NetworkCopy], NetworkView]


@dataclass(frozen=True, slots=True)
class ImportStatus:
    """How one network's import stands."""

    network: str
    mode: ImportMode
    ok: bool = False
    error: str | None = None
    """The last run's failure; the copy held is the last good one."""
    last_run_at: dt.datetime | None = None
    last_success_at: dt.datetime | None = None
    generation: int | None = None
    """The generation of the copy held."""
    generation_seen_at: dt.datetime | None = None
    """When this network first saw that generation, by its own clock."""
    carried: tuple[str, ...] = ()
    """Items that did not read and kept the copy held's version."""
    skipped: tuple[str, ...] = ()
    """Items that did not read and had none to keep."""

    def stale(self, now: dt.datetime, after: dt.timedelta) -> bool:
        """No success for longer than ``after``, or none at all."""
        return self.last_success_at is None or now - self.last_success_at > after


@dataclass(frozen=True, slots=True)
class Imported:
    """A network's status, and its copy with the use cases over it, once one is held."""

    status: ImportStatus
    view: NetworkView | None = None


class NetworkImports:
    """The configured imports, their statuses and the copies held."""

    def __init__(
        self,
        sources: Sequence[ImportSource],
        *,
        name: str,
        reader_for: ReaderFor,
        view_of: ViewOf,
        stale_after: dt.timedelta,
        clock: Clock = system_clock,
        observe: Callable[[Imported], None] = lambda _: None,
    ) -> None:
        """Import ``sources``; ``name`` is this install's network (empty: unnamed).

        ``reader_for`` builds a run's reader, ``view_of`` the use cases over a
        new copy; ``observe`` hears every run's outcome (the metrics).
        """
        self.name = name
        self._sources = {s.network: s for s in sources}
        self._reader_for = reader_for
        self._view_of = view_of
        self._clock = clock
        self._observe = observe
        self.stale_after = stale_after
        self._held: dict[str, Imported] = {
            s.network: Imported(ImportStatus(s.network, s.mode)) for s in sources
        }
        for imported in self._held.values():
            observe(imported)

    @property
    def now(self) -> dt.datetime:
        """This network's clock."""
        return self._clock()

    def all(self) -> list[Imported]:
        """Every configured network, in the order configured."""
        return [self._held[network] for network in self._sources]

    def view(self, network: str) -> NetworkView:
        """The copy held of ``network``; ``ResourceNotFoundError`` for one not configured."""
        imported = self._held.get(network)
        if imported is None:
            raise ResourceNotFoundError(f"network {network!r} is not one this install imports")
        if imported.view is None:
            why = f": {imported.status.error}" if imported.status.error else ""
            raise NetworkNotImportedError(f"{network} is not imported yet{why}")
        return imported.view

    async def run(self) -> None:
        """Import every network once; each one's failure is its own."""
        await asyncio.gather(*(self.import_one(network) for network in self._sources))

    async def import_one(self, network: str) -> Imported:
        """Read ``network`` once and keep its export when it passes the checks."""
        source = self._sources[network]
        before = self._held[network]
        now = self._clock()
        try:
            after = await self._read(source, before, now)
        except (ImportReadError, HandoffError, ImportRefusedError) as exc:
            after = self._failed(before, str(exc), now)
        except Exception as exc:
            logger.exception("network import of %s failed unexpectedly", network)
            after = self._failed(before, f"unexpected {type(exc).__name__}: {exc}", now)
        self._held[network] = after
        self._observe(after)
        return after

    def _failed(self, before: Imported, error: str, now: dt.datetime) -> Imported:
        logger.warning("network import of %s refused: %s", before.status.network, error)
        status = replace(before.status, ok=False, error=error, last_run_at=now)
        return replace(before, status=status)

    async def _read(self, source: ImportSource, before: Imported, now: dt.datetime) -> Imported:
        reader = self._reader_for(source)
        try:
            series = await reader.fetch(FAMILIES, prefix=PREFIX, now=now)
        finally:
            await reader.aclose()
        decoded = decode(series, network=source.network)
        held = before.view.copy if before.view is not None else None
        max_age = dt.timedelta(seconds=source.max_age_seconds)
        is_new = judge(
            decoded,
            held,
            held_since=before.status.generation_seen_at,
            max_age=None if source.mode is ImportMode.FILE else max_age,
            now=now,
        )
        status = replace(before.status, ok=True, error=None, last_run_at=now, last_success_at=now)
        if source.mode is ImportMode.FILE and (
            late := overdue(decoded.generation, max_age=max_age, now=now)
        ):
            # Shown all the same, as old: the newest file there is beats no copy at all
            logger.warning("network import of %s is overdue: %s", source.network, late)
            status = replace(before.status, ok=False, error=late, last_run_at=now)
        if not is_new:
            return replace(before, status=status)
        result = merged(decoded, held)
        if result.carried or result.skipped:
            logger.warning(
                "network import of %s: carried %s, skipped %s",
                source.network,
                list(result.carried)[:20],
                list(result.skipped)[:20],
            )
        status = replace(
            status,
            generation=result.copy.generation,
            generation_seen_at=now,
            carried=result.carried,
            skipped=result.skipped,
        )
        return Imported(status, self._view_of(source.network, result.copy))
