"""``GET /api/day1/networks``: this install's network and each import's status (ADR-0081).

Everyone signed in reads it: the web shows the network switch from it. A
viewer's counts are what a viewer may see (tenants' clusters, the flavors, no
policy) and a failed import's reason is not theirs to read (it names hosts).
The copy itself is served by ``network_mirror.py``.
"""

from __future__ import annotations

import datetime as dt
from typing import Final, Literal

from fastapi import APIRouter
from pydantic import BaseModel

from wingman_core.domain.users import User
from wingman_core.web.auth import CurrentUser
from wingman_day1.api.deps import Context
from wingman_day1.application.network_imports import Imported, NetworkImports
from wingman_day1.domain.visibility import sees_cluster

router = APIRouter(prefix="/api/day1/networks", tags=["networks"])

VIEWER_ERROR: Final = "the last import failed; an admin can see why"


class NetworkImportOut(BaseModel):
    """One other network's import."""

    network: str
    mode: Literal["thanos", "direct", "file"]
    """How it arrives: ``file`` is carried over by hand, so its age is ``generated_at``'s."""
    imported: bool
    """A copy is held: the network can be shown."""
    ok: bool
    """The last run succeeded."""
    stale: bool
    """No success for longer than ``NETWORK_IMPORT_STALE_AFTER_SECONDS``, or none yet."""
    error: str | None
    """Why the last run failed; the copy held is the last good one."""
    last_run_at: dt.datetime | None
    last_success_at: dt.datetime | None
    generated_at: dt.datetime | None
    """When the other network built the copy held, by its clock."""
    clusters: int
    """The clusters of the copy the caller may see."""
    flavors: int
    policies: int
    """An admin's count; a viewer reads no policy."""

    @classmethod
    def of(cls, imported: Imported, imports: NetworkImports, user: User) -> NetworkImportOut:
        """From the import's status and copy, as ``user`` may read them."""
        status = imported.status
        copy = imported.view.copy if imported.view else None
        clusters = (
            [c for c in copy.clusters if sees_cluster(user, c.name, mce=c.mce)] if copy else []
        )
        error = status.error if user.is_admin or status.error is None else VIEWER_ERROR
        return cls(
            network=status.network,
            mode=status.mode.value,
            imported=copy is not None,
            ok=status.ok,
            stale=status.stale(imports.now, imports.stale_after),
            error=error,
            last_run_at=status.last_run_at,
            last_success_at=status.last_success_at,
            generated_at=copy.generated_at if copy else None,
            clusters=len(clusters),
            flavors=len(copy.flavors) if copy else 0,
            policies=len(copy.policies) if copy and user.is_admin else 0,
        )


class NetworkBoardOut(BaseModel):
    """``GET /api/day1/networks``."""

    network: str | None
    """``NETWORK_NAME``: this install's network; ``null`` when it is not named."""
    site_prefix: str
    """``NETWORK_SITE_PREFIX``: what this network's new names put before the site; usually none."""
    imports: list[NetworkImportOut]
    """Each network ``NETWORK_IMPORTS`` lists, in its order; empty, the switch is not shown."""


@router.get("")
async def networks(context: Context, user: CurrentUser) -> NetworkBoardOut:
    """This install's network and each other network's import."""
    imports = context.networks
    return NetworkBoardOut(
        network=imports.name or None,
        site_prefix=context.sites.site_prefix,
        imports=[NetworkImportOut.of(i, imports, user) for i in imports.all()],
    )
