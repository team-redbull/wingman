"""Another network's MCEs, flavors, policies, freezes and add-ons, read-only (ADR-0081).

As ``network_mirror.py``: each route answers what the local route of the
same path answers, from the copy held. The MCEs and flavors are read by this
network's own use cases over the copy's files; a flavor's clusters and drift,
the policies' status and day2's add-ons are the sender's own answers. A
freeze's state is computed now, by this network's clock, from its start and
end; its merge requests stay in the other network, so none is pending here.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Mapping
from typing import Annotated, Final

from fastapi import APIRouter, Path, Query
from pydantic import ValidationError

from wingman_core.domain.freezes import Freeze
from wingman_core.domain.redaction import Redactor
from wingman_core.web.auth import AdminUser, CurrentUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.freezes_schemas import FreezeBoardOut, FreezeOut
from wingman_day1.api.v1.network_mirror import View, drift_out
from wingman_day1.api.v1.policies_schemas import PolicyOut
from wingman_day1.api.v1.sites_schemas import MceOut
from wingman_day1.api.v1.specs_schemas import SpecClusterOut, SpecDriftOut, SpecOut
from wingman_day1.api.v1.visible import all_shown, cluster_ref, redactor, shown
from wingman_day1.application.network_view import NetworkView
from wingman_day1.domain.errors import Day2UnavailableError
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.visibility import seen

router = APIRouter(prefix="/api/day1/networks/{network}", tags=["networks"])

Name = Annotated[str, Path(min_length=1, max_length=63)]
Mce = Annotated[str | None, Query(max_length=63, description="MCE folder")]

DAY2_ADMIN_ONLY: Final = frozenset({"mce", "argo", "gitlab_url"})
"""day2's ``ADMIN_ONLY`` fields in its cluster add-ons answer (``ClusterInstalledOut``)."""


def _flavor_drifts(view: NetworkView, name: str) -> list[tuple[ClusterRef, Mapping[str, object]]]:
    """The sender's drift of each cluster whose header names the flavor, in the tree's order."""
    named = {c.key for c in view.copy.clusters if c.facts.get("flavor") == name}
    return [(ref, d) for ref, d in view.drifts if (ref.site, ref.mce, ref.name) in named]


@router.get("/mces")
async def mces(
    view: View, user: AdminUser, site: Annotated[str | None, Query(max_length=63)] = None
) -> list[MceOut]:
    """``GET /api/day1/mces`` of the copy: its Customer MCEs and seeds, an admin's as here."""
    return [MceOut.of(mce) for mce in await view.sites.mces(site)]


@router.get("/specs")
async def specs(view: View, user: CurrentUser) -> list[SpecOut]:
    """``GET /api/day1/specs`` of the copy."""
    return [SpecOut.of(entry) for entry in await view.specs.entries()]


@router.get("/specs/{name}")
async def spec(name: Name, view: View, user: CurrentUser) -> SpecOut:
    """``GET /api/day1/specs/{name}`` of the copy."""
    return SpecOut.of(await view.specs.entry(name))


@router.get("/specs/{name}/clusters")
async def spec_clusters(name: Name, view: View, user: CurrentUser) -> list[SpecClusterOut]:
    """``GET /api/day1/specs/{name}/clusters``, from the sender's drift answers."""
    rows: list[SpecClusterOut] = []
    for ref, drift in seen(user, _flavor_drifts(view, name), lambda pair: pair[0]):
        out = drift_out(view, ref, drift)
        rows.append(
            SpecClusterOut(
                name=out.cluster,
                site=out.site,
                mce=out.mce,
                state=out.state,
                is_drifted=out.is_drifted,
                error=out.error,
                spec_version=out.spec_version,
                update=out.update,
            )
        )
    return await all_shown(view, user, rows)


@router.get("/specs/{name}/drift")
async def spec_drift(name: Name, view: View, user: CurrentUser) -> list[SpecDriftOut]:
    """``GET /api/day1/specs/{name}/drift``, from the sender's drift answers."""
    rows: list[SpecDriftOut] = []
    for ref, drift in seen(user, _flavor_drifts(view, name), lambda pair: pair[0]):
        out = drift_out(view, ref, drift)
        rows.append(
            SpecDriftOut(
                cluster=out.cluster,
                site=out.site,
                mce=out.mce,
                state=out.state,
                is_drifted=out.is_drifted,
                spec_version=out.spec_version,
                error=out.error,
                update=out.update,
            )
        )
    return await all_shown(view, user, rows)


def _now_state(freeze: FreezeOut, now: dt.datetime) -> FreezeOut:
    """``freeze`` with its state at ``now``, by the rule a local freeze follows."""
    rule = Freeze(name=freeze.name, reason=freeze.reason, until=freeze.until, starts=freeze.starts)
    return freeze.model_copy(update={"state": rule.state(now).value})


def _policies(view: NetworkView, now: dt.datetime) -> list[PolicyOut]:
    """The sender's policy statuses that read; each freeze's state at ``now``."""
    found: list[PolicyOut] = []
    for item in view.policies:
        if item.status is None:
            continue
        try:
            out = PolicyOut.model_validate(item.status)
        except ValidationError:
            continue
        if out.freeze is not None:
            out = out.model_copy(update={"freeze": _now_state(out.freeze, now)})
        found.append(out)
    return found


@router.get("/policies")
async def policies(view: View, context: Context, user: AdminUser) -> list[PolicyOut]:
    """``GET /api/day1/policies`` of the copy: an admin's, as the local one."""
    return _policies(view, context.networks.now)


@router.get("/freezes")
async def freezes(view: View, context: Context, user: CurrentUser) -> FreezeBoardOut:
    """``GET /api/day1/freezes`` of the copy: its freezes now; none of its MRs is pending here."""
    now = context.networks.now
    found = [p.freeze for p in _policies(view, now) if p.freeze is not None]
    found.sort(key=lambda f: (f.until, f.name), reverse=True)
    return await shown(view, user, FreezeBoardOut(now=now, freezes=found, pending=[]))


def _viewer_json(value: object, hide: Redactor) -> object:
    """day2's answer as day2 gives a viewer: its admin-only fields null, its texts redacted."""
    match value:
        case dict():
            return {
                key: None if key in DAY2_ADMIN_ONLY else _viewer_json(item, hide)
                for key, item in value.items()
            }
        case list():
            return [_viewer_json(item, hide) for item in value]
        case str():
            return hide.text(value)
        case _:
            return value


@router.get("/day2/clusters/{cluster}/addons")
async def cluster_addons(
    cluster: str, view: View, user: CurrentUser, mce: Mce = None
) -> dict[str, object]:
    """day2's ``GET /api/day2/clusters/{cluster}/addons``, as the sender's day2 answered it."""
    ref = await cluster_ref(view, user, cluster, None, mce)
    item = view.cluster(ref)
    if item is None or item.addons is None:
        why = item.addons_error if item and item.addons_error else "it sent none"
        raise Day2UnavailableError(f"{view.network}'s add-ons of {ref.name} are not known: {why}")
    answer = dict(item.addons)
    if user.is_admin:
        return answer
    shown_json = _viewer_json(answer, await redactor(view, user))
    return shown_json if isinstance(shown_json, dict) else {}
