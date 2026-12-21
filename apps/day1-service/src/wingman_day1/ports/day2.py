"""The day2 service, as day1 asks it: what is installed, and installs (ADR-0044)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from wingman_core.domain.users import User
from wingman_day1.domain.addons import (
    Day2InstallRequest,
    Day2InstallResult,
    InstalledAddon,
    RequestedAddon,
)
from wingman_day1.domain.paths import ClusterRef


class Day2Addons(Protocol):
    """What the day2 service reports as installed. Raises ``Day2UnavailableError``."""

    async def installed(self, cluster: ClusterRef) -> list[InstalledAddon]:
        """Addons installed on ``cluster``."""
        ...


class Day2Charts(Protocol):
    """Day2's whole answer about a cluster's add-ons, as the export carries it (ADR-0081)."""

    async def charts(self, cluster: ClusterRef) -> dict[str, object]:
        """``GET /api/day2/clusters/{name}/addons`` as day2 answers an admin.

        Raises ``Day2UnavailableError``.
        """
        ...


class Day2Installs(Protocol):
    """Day2 opening a cluster's add-on install MRs: a rollout's, a sync's, an import's.

    Day1 never writes a day2 repo itself: it asks the day2 service, which
    opens its MRs as for any request (one per team), in a session of
    ``as_user`` (the person who asked, or the rollout's service user;
    ADR-0044, ADR-0037's 2026-11-25 amendment). Raises
    ``Day2UnavailableError`` when day2 does not answer, or answers with a
    server error; a request day2 may have acted on is never resent (the next
    ask reads ``open_installs`` first).
    """

    async def open_installs(
        self, cluster: ClusterRef, *, as_user: User
    ) -> list[Day2InstallRequest]:
        """Day2's open Wingman MRs that install add-ons on ``cluster``."""
        ...

    async def install(
        self,
        cluster: ClusterRef,
        addons: Sequence[RequestedAddon],
        *,
        message: str,
        as_user: User,
    ) -> Day2InstallResult:
        """Ask day2 to install ``addons`` on ``cluster``: an MR per team; refusals in ``failed``."""
        ...
