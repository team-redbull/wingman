"""``/api/day1/configs``: every machine config and tuning profile, and what uses it (ADR-0077).

The Configs page of the Infrastructure workspace: every route here is an
admin's (``AdminUser``, ADR-0067), reads included. A delete opens a merge
request in the day1 repo, approved by another admin in Approvals; nothing
is ever deleted by itself.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.configs_schemas import ConfigsOut
from wingman_day1.api.v1.schemas import MRDetailOut, change_out
from wingman_day1.application.approvals import RepoKey

router = APIRouter(prefix="/api/day1/configs", tags=["configs"])

ConfigPath = Annotated[str, Query(min_length=1, max_length=1024)]
LastCommit = Annotated[str | None, Query(min_length=7, max_length=64)]


@router.get("")
async def list_configs(context: Context, user: AdminUser) -> ConfigsOut:
    """Every config the catalogues offer, by kind, with what uses it and its last change."""
    return ConfigsOut.of(await context.configs.overview())


@router.delete("")
async def delete_config(
    path: ConfigPath, context: Context, user: AdminUser, last_commit_id: LastCommit = None
) -> MRDetailOut:
    """Open the MR that deletes one config file nothing uses.

    ``409 CONFIG_IN_USE`` when something names it now (``details.problems``
    says what), ``409`` when an open MR already deletes it or the file moved
    since it was read, ``404`` for a path that is no config Wingman lists.
    """
    result = await context.configs.delete(path, user=user, last_commit_id=last_commit_id)
    return change_out(RepoKey.DAY1, result.merge_request)
