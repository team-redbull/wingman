"""``/api/day1/clusters/{name}/policies``: one cluster and the platform's policies (ADR-0076).

Admins only (``AdminUser``): a policy is an infrastructure object, so a
viewer's ``403`` comes before anything is read (ADR-0067). Kept apart from
``clusters.py`` so that module stays small (ADR-0056).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.visible import cluster_ref
from wingman_day1.application.cluster_policies import ClusterPolicies

router = APIRouter(prefix="/api/day1/clusters", tags=["policies"])

Site = Annotated[str | None, Query(max_length=63, description="Site folder")]
Mce = Annotated[str | None, Query(max_length=63, description="MCE folder")]


class ClusterLimitOut(BaseModel):
    """A ``cluster-nodes`` limit on the cluster."""

    policy: str
    max: int
    over: bool
    """The cluster has more nodes than it allows: kept, and it cannot grow."""


class ClusterPoliciesOut(BaseModel):
    """``GET /api/day1/clusters/{name}/policies``."""

    cluster: str
    nodes: int | None
    """Its NodePools' replicas, summed as the chart renders them; ``None``: no parse."""
    limits: list[ClusterLimitOut]

    @classmethod
    def of(cls, found: ClusterPolicies) -> ClusterPoliciesOut:
        """From the use case."""
        nodes = found.nodes
        return cls(
            cluster=found.ref.name,
            nodes=nodes,
            limits=[
                ClusterLimitOut(
                    policy=limit.policy,
                    max=limit.maximum,
                    over=nodes is not None and limit.over(nodes),
                )
                for limit in found.limits
            ],
        )


@router.get("/{name}/policies")
async def cluster_policies(
    name: str, context: Context, user: AdminUser, site: Site = None, mce: Mce = None
) -> ClusterPoliciesOut:
    """The cluster's nodes against every ``cluster-nodes`` limit."""
    ref = await cluster_ref(context, user, name, site, mce)
    return ClusterPoliciesOut.of(await context.cluster_policies.for_cluster(ref))
