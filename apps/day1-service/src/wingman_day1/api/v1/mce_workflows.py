"""Create a Customer MCE and add nodes to one, through the platform's workflows (ADR-0082).

``GET /api/day1/mce-runs`` always answers: what is off says why. So do the
Customer MCEs' values (``GET /mce-values``) and an MCE's own nodes
(``GET /mces/{mce}/nodes``), whatever is on here. The other three answer 501
while their setting is off or there is no orchestrator.
Admins only (``AdminUser``), reads too: a viewer sees no MCE and no server
(ADR-0067). ``POST /api/day1/sites`` stays gone (405): Wingman makes no site.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context, MceNodes, MceWorkflowUse
from wingman_day1.api.v1.inventory_schemas import AddServersOut
from wingman_day1.api.v1.mce_workflows_schemas import (
    AddNodesIn,
    CreateMceIn,
    MceRunsOut,
    MceStartedOut,
    MceValuesOut,
    NodeCandidatesOut,
    OwnNodesOut,
)

router = APIRouter(prefix="/api/day1", tags=["mces"])

Name = Annotated[str, Path(min_length=1, max_length=63)]


@router.get("/mce-runs")
async def list_mce_runs(user: AdminUser, service: MceWorkflowUse) -> MceRunsOut:
    """Whether each start works here, and the newest runs of both workflows, newest first."""
    return MceRunsOut.of(await service.board())


@router.get("/mce-values")
async def list_mce_values(context: Context, user: AdminUser) -> list[MceValuesOut]:
    """What each Customer MCE's ``values.yaml`` sets: Create MCE fills a new one's from them."""
    return [MceValuesOut.of(file) for file in await context.sites.customer_mce_values()]


@router.post("/sites/{site}/mces", status_code=202)
async def create_mce(
    site: Name, body: CreateMceIn, user: AdminUser, service: MceWorkflowUse
) -> MceStartedOut:
    """Start create-upi-cluster for a new Customer MCE at ``site``. Never retried.

    The workflow opens the day1 merge request that adds the MCE's folder and
    waits for a person to merge it: Wingman writes no folder.
    """
    workflow_id = await service.create(site, body.name, values=body.values, user=user)
    return MceStartedOut(workflow_id=workflow_id)


@router.get("/mces/{mce}/node-candidates")
async def list_node_candidates(
    mce: Name, user: AdminUser, service: MceWorkflowUse
) -> NodeCandidatesOut:
    """The free servers of the MCE's (or the seed's) site, and why one is not offered."""
    return NodeCandidatesOut.of(await service.candidates(mce))


@router.get("/mces/{mce}/nodes")
async def list_nodes(mce: Name, user: AdminUser, service: MceNodes) -> OwnNodesOut:
    """The nodes of the MCE's (or the seed's) own cluster, not of its hosted clusters.

    From the MCE with live status, else the physical workers server-scan has
    for it; ``source`` says which and ``detail`` why.
    """
    return OwnNodesOut.of(await service.nodes(mce))


@router.post("/mces/{mce}/nodes", status_code=202)
async def add_nodes(
    mce: Name, body: AddNodesIn, user: AdminUser, service: MceWorkflowUse
) -> AddServersOut:
    """Start add-server-to-upi: servers join the MCE's own cluster, a run each. Never retried.

    Not Install servers: that makes servers Agents for hosted clusters.
    ``root_device`` is wiped on every one of them.
    """
    start = await service.add_nodes(
        mce,
        body.servers,
        root_device=body.root_device,
        bond_mode=body.bond_mode,
        user=user,
    )
    return AddServersOut.of(start)
