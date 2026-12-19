"""``/api/day1/policies``: the platform's policies, files in the day1 repo (ADR-0076).

A policy is an infrastructure object: every route here is an admin's
(``AdminUser``, ADR-0067), reads included. Creating, changing or removing
one opens a merge request in the day1 repo, approved by another admin in
Approvals. A replacement whose ``from`` nothing uses any more is done, and
Retire deletes it with its ``from`` files by one merge request (ADR-0077).
"""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Path, Query
from pydantic import BaseModel, Field

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.configs_schemas import RetirementOut
from wingman_day1.api.v1.freezes_schemas import FreezeOut, LiftIn
from wingman_day1.api.v1.policies_schemas import PolicyOut, PolicyPreviewOut
from wingman_day1.api.v1.schemas import MRDetailOut, change_out
from wingman_day1.application.approvals import RepoKey
from wingman_day1.domain.policies import Policy

router = APIRouter(prefix="/api/day1/policies", tags=["policies"])

Name = Annotated[str, Path(min_length=1, max_length=63)]
LastCommit = Annotated[str | None, Query(min_length=7, max_length=64)]


class RetireIn(BaseModel):
    """``POST /api/day1/policies/{name}/retire``: the commit the policy was read at."""

    last_commit_id: str | None = Field(default=None, min_length=7, max_length=64)


@router.get("")
async def list_policies(context: Context, user: AdminUser) -> list[PolicyOut]:
    """Every policy, with who is over a limit or still on a replacement's ``from``.

    A replacement says whether it is done, and what Retire deletes (ADR-0077);
    a freeze, whether it is active, upcoming or ended (ADR-0079).
    """
    statuses, retirements, board = await asyncio.gather(
        context.policies.overview(), context.configs.retirements(), context.freezes.board()
    )
    freezes = {view.freeze.name: FreezeOut.of(view) for view in board.freezes}
    return [
        PolicyOut.of(
            status,
            retirement=RetirementOut.of(retirements.get(status.entry.name)),
            freeze=freezes.get(status.entry.name),
        )
        for status in statuses
    ]


@router.post("/preview")
async def preview_policy(policy: Policy, context: Context, user: AdminUser) -> PolicyPreviewOut:
    """What the policy would find if it were saved; nothing is written."""
    status, exists = await context.policies.preview(policy)
    return PolicyPreviewOut.preview(status, exists=exists)


@router.get("/{name}")
async def get_policy(name: Name, context: Context, user: AdminUser) -> PolicyOut:
    """One policy and what it finds."""
    status, retirements, board = await asyncio.gather(
        context.policies.get(name), context.configs.retirements(), context.freezes.board()
    )
    view = next((v for v in board.freezes if v.freeze.name == name), None)
    return PolicyOut.of(
        status,
        retirement=RetirementOut.of(retirements.get(name)),
        freeze=FreezeOut.of(view) if view is not None else None,
    )


@router.post("", status_code=201)
async def create_policy(policy: Policy, context: Context, user: AdminUser) -> MRDetailOut:
    """Open the MR that adds ``policies/<name>.yaml``."""
    result = await context.policies.create(policy, user=user)
    return change_out(RepoKey.DAY1, result.merge_request)


@router.put("/{name}")
async def update_policy(
    name: Name,
    policy: Policy,
    context: Context,
    user: AdminUser,
    last_commit_id: LastCommit = None,
) -> MRDetailOut:
    """Open the MR that changes the policy (same name)."""
    result = await context.policies.update(name, policy, user=user, last_commit_id=last_commit_id)
    return change_out(RepoKey.DAY1, result.merge_request)


@router.delete("/{name}")
async def delete_policy(
    name: Name, context: Context, user: AdminUser, last_commit_id: LastCommit = None
) -> MRDetailOut:
    """Open the MR that removes the policy."""
    result = await context.policies.delete(name, user=user, last_commit_id=last_commit_id)
    return change_out(RepoKey.DAY1, result.merge_request)


@router.post("/{name}/retire", status_code=201)
async def retire_policy(
    name: Name, body: RetireIn, context: Context, user: AdminUser
) -> MRDetailOut:
    """Open the MR that deletes a done replacement and its ``from`` files (ADR-0077).

    ``409 CONFIG_IN_USE`` while something still names its ``from``; ``422``
    for a limit or a file that does not parse (Remove deletes those).
    """
    result = await context.configs.retire(name, user=user, last_commit_id=body.last_commit_id)
    return change_out(RepoKey.DAY1, result.merge_request)


@router.post("/{name}/lift", status_code=201)
async def lift_freeze(name: Name, body: LiftIn, context: Context, user: AdminUser) -> MRDetailOut:
    """Open the MR that lifts a freeze early: ``until`` now, or removed if not started (ADR-0079).

    A second admin approves it, as any policy's; a freeze never refuses it.
    """
    result = await context.policies.lift(name, user=user, last_commit_id=body.last_commit_id)
    return change_out(RepoKey.DAY1, result.merge_request)
