"""Change freezes (ADR-0079): which are active, who opened them, and the check every write makes.

A freeze is a policy file (``policies/freeze-<…>.yaml``, ADR-0076), read
through the policy catalogue, so one merged counts within the cache TTL, or
at once with the GitLab webhook. ``wingman_core.domain.freezes`` decides
when one is active and which writes it refuses; here the reads meet it:

- :meth:`FreezeService.require_open` is the ``WriteGate`` every day1 and
  specs merge request passes before its commit, by the files it changes;
- :meth:`FreezeService.require_mce` and :meth:`FreezeService.require_cluster`
  are what a workflow start passes, by its MCE (and the MCE's site) or its
  cluster; :meth:`FreezeService.require_new_mce` an MCE's create, by the site
  it is asked at;
- :meth:`FreezeService.board` is what the pages show: every freeze, active,
  upcoming or ended, who opened it and when it started (a freeze without
  ``from`` starts when its merge request merges), and the freezes' merge
  requests still waiting for a second admin.
"""

from __future__ import annotations

import asyncio
import datetime as dt
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from wingman_core.domain.freezes import (
    Freeze,
    FreezeState,
    Target,
    is_freeze_name,
    require_open,
    targets_of,
)
from wingman_core.domain.git import RepoPath
from wingman_core.domain.merge_request import MergeRequest, MRState
from wingman_core.domain.mr_conventions import (
    WINGMAN_LABEL,
    ResourceType,
    parse_mr_description,
)
from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.tree import read_tree
from wingman_day1.ports.repos import RepoReads

MERGED_READ = 100
"""The newest merged day1 MRs searched for the one that made a freeze."""


@dataclass(frozen=True, slots=True)
class FreezeView:
    """One freeze as the pages show it."""

    freeze: Freeze
    state: FreezeState
    started_at: dt.datetime | None
    """``from``, else when the merge request that made it merged; ``None`` when not known."""
    opened_by: str | None
    """Who asked for it, from its merge request's footer (ADR-0007)."""
    approved_at: dt.datetime | None
    """When its merge request merged: a second admin approved it then."""
    last_commit_id: str | None
    """The commit the repo was read at: a Lift sends it back."""


@dataclass(frozen=True, slots=True)
class PendingFreeze:
    """A freeze's merge request waiting for a second admin."""

    name: str
    action: str
    """``create`` (a new freeze), ``update`` (a Lift or a change), ``delete``."""
    requested_by: str
    merge_request: MergeRequest


@dataclass(frozen=True, slots=True)
class FreezeBoard:
    """Every freeze, and their merge requests still open."""

    freezes: tuple[FreezeView, ...]
    pending: tuple[PendingFreeze, ...]
    now: dt.datetime


class FreezeService:
    """Read the freezes; refuse a write in an active one's scope."""

    def __init__(
        self, catalog: PolicyCatalog, day1: RepoReads, *, clock: Clock = system_clock
    ) -> None:
        """Read the policies through ``catalog``, the tree and the MRs through ``day1``."""
        self._catalog = catalog
        self._day1 = day1
        self._clock = clock

    # ── The checks ──────────────────────────────────────────────────────────

    async def require_open(self, paths: Sequence[RepoPath]) -> None:
        """See ``WriteGate.require_open``: by the targets of the files a write changes."""
        targets = targets_of(paths)
        if targets:
            await self._require(targets)

    async def require_mce(self, mce: str) -> None:
        """A workflow start on ``mce``: refused while a freeze covers the MCE or its site."""
        tree = await read_tree(self._day1)
        site = next((s for s, m in tree.mces if m == mce), None)
        await self._require([Target(site, mce)])

    async def require_new_mce(self, site: str, mce: str) -> None:
        """The create of ``mce``, which has no folder yet: by the ``site`` it is asked at."""
        await self._require([Target(site, mce)])

    async def require_cluster(self, name: str) -> None:
        """A start on the cluster file ``<name>.yaml``: by its site and MCE, wherever it is."""
        refs = (await read_tree(self._day1)).find(name)
        await self._require([Target(r.site, r.mce) for r in refs] or [Target()])

    async def freezes(self) -> list[Freeze]:
        """Every freeze policy that parses, by name."""
        return [
            p.spec.freeze.freeze(p.name)
            for p in await self._catalog.policies()
            if p.spec.freeze is not None
        ]

    # ── The board ───────────────────────────────────────────────────────────

    async def board(self) -> FreezeBoard:
        """Every freeze, newest end first, and their merge requests still open."""
        entries, merged, opened = await asyncio.gather(
            self._catalog.entries(),
            self._day1.merge_requests(
                state=MRState.MERGED, labels=(WINGMAN_LABEL,), limit=MERGED_READ
            ),
            self._day1.merge_requests(state=MRState.OPENED, labels=(WINGMAN_LABEL,)),
        )
        now = self._clock()
        made = _made_by(merged)
        views = [
            _view(entry.policy.spec.freeze.freeze(entry.name), entry.last_commit_id, made, now)
            for entry in entries
            if entry.policy is not None and entry.policy.spec.freeze is not None
        ]
        views.sort(key=lambda v: (v.freeze.until, v.freeze.name), reverse=True)
        return FreezeBoard(tuple(views), tuple(_pending(opened)), now)

    async def _require(self, targets: Sequence[Target]) -> None:
        require_open(await self.freezes(), targets, self._clock())


def _made_by(merged: Iterable[MergeRequest]) -> dict[str, MergeRequest]:
    """Each freeze's create merge request, by the freeze's name (the newest wins)."""
    found: dict[str, MergeRequest] = {}
    for mr in sorted(merged, key=lambda m: m.merged_at or m.updated_at):
        footer = parse_mr_description(mr.description)
        if (
            footer is not None
            and footer.resource_type is ResourceType.POLICY
            and footer.action == "create"
            and is_freeze_name(footer.resource_name)
        ):
            found[footer.resource_name] = mr
    return found


def _view(
    freeze: Freeze, last_commit_id: str | None, made: dict[str, MergeRequest], now: dt.datetime
) -> FreezeView:
    mr = made.get(freeze.name)
    footer = parse_mr_description(mr.description) if mr is not None else None
    return FreezeView(
        freeze,
        freeze.state(now),
        freeze.starts or (mr.merged_at if mr is not None else None),
        footer.author if footer is not None else None,
        mr.merged_at if mr is not None else None,
        last_commit_id,
    )


def _pending(opened: Iterable[MergeRequest]) -> list[PendingFreeze]:
    found: list[PendingFreeze] = []
    for mr in opened:
        footer = parse_mr_description(mr.description)
        if (
            footer is not None
            and footer.resource_type is ResourceType.POLICY
            and is_freeze_name(footer.resource_name)
        ):
            found.append(PendingFreeze(footer.resource_name, footer.action, footer.author, mr))
    return found
