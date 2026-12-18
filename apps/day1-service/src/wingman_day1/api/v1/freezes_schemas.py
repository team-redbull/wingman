"""The bodies of ``/api/day1/freezes`` (ADR-0079): every change freeze, and their MRs still open.

Everyone signed in reads the freezes (the red bar is for everyone); a
viewer's answer names sites but no MCE, and carries no merge request
(ADR-0068).
"""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from wingman_core.web.viewer import ADMIN_ONLY
from wingman_day1.application.freezes import FreezeBoard, FreezeView, PendingFreeze


class FreezeOut(BaseModel):
    """One freeze: why, when, where, and who opened it."""

    name: str
    reason: str
    state: Literal["upcoming", "active", "ended"]
    starts: dt.datetime | None
    """``from`` in the file; ``None``: from when its merge request merged."""
    started_at: dt.datetime | None
    """``starts``, else when it merged; ``None`` when not known."""
    until: dt.datetime
    whole_platform: bool
    sites: list[str]
    mces: Annotated[list[str] | None, ADMIN_ONLY]
    opened_by: str | None
    """Who asked for it (its merge request's footer)."""
    approved_at: dt.datetime | None
    """When a second admin's approval merged it."""
    last_commit_id: Annotated[str | None, ADMIN_ONLY]
    """A Lift sends it back."""

    @classmethod
    def of(cls, view: FreezeView) -> FreezeOut:
        """From the board."""
        freeze = view.freeze
        return cls(
            name=freeze.name,
            reason=freeze.reason,
            state=view.state.value,
            starts=freeze.starts,
            started_at=view.started_at,
            until=freeze.until,
            whole_platform=freeze.whole_platform,
            sites=list(freeze.sites),
            mces=list(freeze.mces),
            opened_by=view.opened_by,
            approved_at=view.approved_at,
            last_commit_id=view.last_commit_id,
        )


class PendingFreezeOut(BaseModel):
    """A freeze's merge request waiting for a second admin."""

    name: str
    action: str
    """``create``, ``update`` (a Lift) or ``delete``."""
    requested_by: str
    iid: int
    web_url: str

    @classmethod
    def of(cls, pending: PendingFreeze) -> PendingFreezeOut:
        """From the board."""
        mr = pending.merge_request
        return cls(
            name=pending.name,
            action=pending.action,
            requested_by=pending.requested_by,
            iid=mr.ref.iid,
            web_url=mr.web_url,
        )


class FreezeBoardOut(BaseModel):
    """``GET /api/day1/freezes``."""

    now: dt.datetime
    """Day1's clock: the states are at this time."""
    freezes: list[FreezeOut]
    """Newest end first: active, upcoming and ended."""
    pending: Annotated[list[PendingFreezeOut] | None, ADMIN_ONLY] = Field(default=None)
    """The freezes' merge requests still open; ``null`` for a viewer."""

    @classmethod
    def of(cls, board: FreezeBoard) -> FreezeBoardOut:
        """From the use case."""
        return cls(
            now=board.now,
            freezes=[FreezeOut.of(v) for v in board.freezes],
            pending=[PendingFreezeOut.of(p) for p in board.pending],
        )


class LiftIn(BaseModel):
    """``POST /api/day1/policies/{name}/lift``: the commit the freeze was read at."""

    last_commit_id: str | None = Field(default=None, min_length=7, max_length=64)
