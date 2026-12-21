"""``/api/day1/networks/{network}/clusters…``: another network's clusters, read-only (ADR-0081).

Each route answers exactly what the local route of the same path answers,
from the copy held of ``network``, so the web shows it with the same
components: the clusters are read by this network's own use cases over the
copy's files, the drift is the sender's own answer. What is this network's,
not the sender's, is left out: the GitLab link, segments-manager's links,
the upgrade hint. A viewer reads it as the local routes: tenants only, no
MCE, seed or KV name (``seen``, ``shown``, ADR-0068). GET only: no write
route exists for another network. An unknown network is 404, one not
imported yet ``503 NETWORK_NOT_IMPORTED``.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query
from fastapi.responses import PlainTextResponse
from pydantic import ValidationError

from wingman_core.web.auth import CurrentUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.cluster_network_schemas import ClusterNetworkOut
from wingman_day1.api.v1.clusters_schemas import (
    ClusterDetailOut,
    ClusterStatusOut,
    DriftSummaryItemOut,
    cluster_detail,
)
from wingman_day1.api.v1.scale_schemas import ScaleOptionsOut, ScaleRunOut
from wingman_day1.api.v1.schemas import ClusterDriftOut
from wingman_day1.api.v1.visible import all_shown, cluster_ref, redactor, shown
from wingman_day1.application.network_view import NetworkView
from wingman_day1.domain.handoff.sources import NETWORK_NAME_MAX_LENGTH
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.visibility import seen

router = APIRouter(prefix="/api/day1/networks/{network}", tags=["networks"])

Site = Annotated[str | None, Query(max_length=63, description="Site folder")]
Mce = Annotated[str | None, Query(max_length=63, description="MCE folder")]


def network_view(
    network: Annotated[str, Path(min_length=1, max_length=NETWORK_NAME_MAX_LENGTH)],
    context: Context,
    user: CurrentUser,
) -> NetworkView:
    """The copy held of ``network``, once the caller is known to be signed in."""
    return context.networks.view(network)


View = Annotated[NetworkView, Depends(network_view)]


def unknown_drift(ref: ClusterRef, why: str) -> ClusterDriftOut:
    """A drift that could not be read from the copy: unknown, never in sync (ADR-0016)."""
    return ClusterDriftOut(
        cluster=ref.name,
        site=ref.site,
        mce=ref.mce,
        state="unknown",
        is_drifted=None,
        spec_name=None,
        spec_version=None,
        current_spec_version=None,
        value_drift=[],
        addon_drift=[],
        version_differences=[],
        error=why,
        update=None,
    )


def drift_out(
    view: NetworkView, ref: ClusterRef, drift: Mapping[str, object] | None
) -> ClusterDriftOut:
    """The sender's drift answer for ``ref``, or unknown with why."""
    if drift is None:
        return unknown_drift(ref, f"{view.network} sent no drift for this cluster")
    try:
        return ClusterDriftOut.model_validate(drift)
    except ValidationError:
        return unknown_drift(ref, f"the drift {view.network} sent could not be read")


@router.get("/clusters")
async def clusters(view: View, user: CurrentUser) -> list[ClusterStatusOut]:
    """``GET /api/day1/clusters`` of the copy: no upgrade hint, upgrades are its network's."""
    found = seen(user, await view.clusters.clusters(), lambda c: c.ref)
    return await all_shown(view, user, [ClusterStatusOut.of(c) for c in found])


@router.get("/clusters/drift-summary")
async def drift_summary(view: View, user: CurrentUser) -> list[DriftSummaryItemOut]:
    """``GET /api/day1/clusters/drift-summary`` of the copy, from the sender's drift answers."""
    rows: list[DriftSummaryItemOut] = []
    for ref, drift in seen(user, view.drifts, lambda pair: pair[0]):
        out = drift_out(view, ref, drift)
        rows.append(
            DriftSummaryItemOut(
                name=out.cluster,
                site=out.site,
                mce=out.mce,
                state=out.state,
                is_drifted=out.is_drifted,
                error=out.error,
                spec_name=out.spec_name,
                spec_version=out.spec_version,
                update=out.update,
            )
        )
    return await all_shown(view, user, rows)


@router.get("/clusters/{name}")
async def cluster(
    name: str, view: View, user: CurrentUser, site: Site = None, mce: Mce = None
) -> ClusterDetailOut:
    """``GET /api/day1/clusters/{name}`` of the copy; its links are its network's, left out."""
    ref = await cluster_ref(view, user, name, site, mce)
    detail = cluster_detail(
        await view.clusters.get(ref),
        gitlab_url="",
        mce_default_mastertag=await view.sites.default_mastertag(ref.site, ref.mce),
        segments_manager=None,
    )
    return await shown(view, user, detail)


@router.get("/clusters/{name}/drift")
async def cluster_drift(
    name: str, view: View, user: CurrentUser, site: Site = None, mce: Mce = None
) -> ClusterDriftOut:
    """``GET /api/day1/clusters/{name}/drift``: the sender's own answer."""
    ref = await cluster_ref(view, user, name, site, mce)
    item = view.cluster(ref)
    return await shown(view, user, drift_out(view, ref, item.drift if item else None))


@router.get("/clusters/{name}/current-yaml", response_class=PlainTextResponse)
async def cluster_current_yaml(
    name: str, view: View, user: CurrentUser, site: Site = None, mce: Mce = None
) -> str:
    """``GET /api/day1/clusters/{name}/current-yaml`` of the copy."""
    ref = await cluster_ref(view, user, name, site, mce)
    return (await redactor(view, user)).text((await view.clusters.get(ref)).content)


@router.get("/clusters/{name}/scale")
async def cluster_sizes(
    name: str, view: View, user: CurrentUser, site: Site = None, mce: Mce = None
) -> ScaleOptionsOut:
    """``GET /api/day1/clusters/{name}/scale``: the file's NodePools and sizes, to read only."""
    ref = await cluster_ref(view, user, name, site, mce)
    return await shown(view, user, ScaleOptionsOut.of(await view.sizes.options(ref)))


@router.get("/clusters/{name}/scale-run")
async def cluster_scale_run(
    name: str, view: View, user: CurrentUser, site: Site = None, mce: Mce = None
) -> ScaleRunOut:
    """``GET /api/day1/clusters/{name}/scale-run``: always 404, its runs stay in its network."""
    run = await view.sizes.run(await cluster_ref(view, user, name, site, mce))
    return await shown(view, user, ScaleRunOut.of(run.without_servers()))


@router.get("/clusters/{name}/network")
async def cluster_network(
    name: str, view: View, user: CurrentUser, site: Site = None, mce: Mce = None
) -> ClusterNetworkOut:
    """``GET /api/day1/clusters/{name}/network``: the file's; segments-manager is this network's."""
    ref = await cluster_ref(view, user, name, site, mce)
    return await shown(
        view, user, ClusterNetworkOut.of(await view.network_reads.network(ref, ledger=False))
    )
