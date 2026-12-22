"""Another network's live status, read-only (ADR-0081's 2026-12-22 amendment).

Its own Wingman read its MCEs for each export, so the answers here are as
old as the copy (``generated_at``): no stream, no read of a hub. The bulk
read is a GET of every cluster the caller sees, since no route of another
network is anything but a GET. A network whose Wingman does not read its MCEs
(``CLUSTER_STATUS_ENABLED`` off there, or a release before 3.92.0) sends none:
``501 FEATURE_DISABLED``, as this network's own routes answer without it.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import ValidationError

from wingman_core.web.auth import CurrentUser
from wingman_core.web.errors import FeatureDisabled
from wingman_day1.api.v1.cluster_status import status_shown
from wingman_day1.api.v1.cluster_status_schemas import ClusterLiveStatusOut
from wingman_day1.api.v1.network_mirror import View
from wingman_day1.api.v1.visible import cluster_ref, redactor
from wingman_day1.application.network_view import NetworkView
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.visibility import seen

router = APIRouter(prefix="/api/day1/networks/{network}/clusters", tags=["networks"])

Mce = Annotated[str | None, Query(max_length=63, description="MCE folder")]


def _status_out(
    view: NetworkView, ref: ClusterRef, status: Mapping[str, object] | None
) -> ClusterLiveStatusOut:
    """The sender's answer for ``ref``, or why it is not known: never a healthy guess."""
    why = f"{view.network} sent no live status for this cluster"
    if status is not None:
        try:
            return ClusterLiveStatusOut.model_validate(status)
        except ValidationError:
            why = f"the live status {view.network} sent could not be read"
    return ClusterLiveStatusOut(
        cluster_name=ref.name,
        hosted_cluster="",
        namespace="",
        hc_phase=None,
        ocp_version=None,
        hc_problems=[],
        node_pools=[],
        error=why,
    )


def _sent(view: NetworkView) -> dict[ClusterRef, Mapping[str, object] | None]:
    """Each cluster's status as sent; ``FeatureDisabled`` when the network sends none at all."""
    found = {ClusterRef(c.site, c.mce, c.name): c.status for c in view.copy.clusters}
    if all(status is None for status in found.values()):
        raise FeatureDisabled(
            f"{view.network} sends no live status: its Wingman runs without "
            "CLUSTER_STATUS_ENABLED, or is older than 3.92.0"
        )
    return found


@router.get("/bulk-status")
async def bulk_status(view: View, user: CurrentUser) -> dict[str, ClusterLiveStatusOut]:
    """Every cluster's live status by name, as ``POST /api/day1/clusters/bulk-status`` answers."""
    sent = _sent(view)
    names = await redactor(view, user)
    return {
        ref.name: status_shown(_status_out(view, ref, status), user, names)
        for ref, status in seen(user, sent.items(), lambda pair: pair[0])
    }


@router.get("/{name}/status")
async def cluster_status(
    name: str, view: View, user: CurrentUser, mce: Mce = None
) -> ClusterLiveStatusOut:
    """``GET /api/day1/clusters/{name}/status``, as the sender read it for the copy."""
    ref = await cluster_ref(view, user, name, None, mce)
    out = _status_out(view, ref, _sent(view).get(ref))
    return status_shown(out, user, await redactor(view, user))
