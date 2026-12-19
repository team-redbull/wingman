"""``/api/day1/freezes``: every change freeze, for the red bar on every page (ADR-0079).

Everyone signed in reads it, viewers included: a freeze stops their changes
too. A viewer's answer names sites but no MCE, its texts without the tree's
MCE names, and no merge request (ADR-0068). Day2 asks it before every write,
as it asks for a cluster's flavor add-ons. A freeze is made, lifted and
removed through the policy routes.
"""

from __future__ import annotations

from fastapi import APIRouter

from wingman_core.web.auth import CurrentUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.freezes_schemas import FreezeBoardOut
from wingman_day1.api.v1.visible import shown

router = APIRouter(prefix="/api/day1/freezes", tags=["policies"])


@router.get("")
async def list_freezes(context: Context, user: CurrentUser) -> FreezeBoardOut:
    """Every freeze, newest end first, active, upcoming or ended; an admin's with their MRs open."""
    return await shown(context, user, FreezeBoardOut.of(await context.freezes.board()))
