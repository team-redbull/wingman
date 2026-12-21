"""Another network's exported series, as the import reads them (ADR-0081). GET only."""

from __future__ import annotations

import datetime as dt
from collections.abc import Mapping, Sequence
from typing import Protocol

from wingman_day1.domain.handoff.families import Sample


class SeriesReader(Protocol):
    """Reads every exported family of one network: from Thanos, or the export page itself."""

    async def fetch(
        self, families: Mapping[str, Sequence[str]], *, prefix: str, now: dt.datetime
    ) -> dict[str, list[Sample]]:
        """Each family's series (by family name without ``prefix``), evaluated at ``now``.

        ``families`` maps each family to its own labels, which are all a reader
        keeps. Raises ``domain.handoff.sources.ImportReadError``.
        """
        ...

    async def aclose(self) -> None:
        """Close the HTTP client."""
        ...
