"""``/api/day1/clusters/{name}/policies`` and ``/policy-swaps``: one cluster and the policies.

ADR-0076: its nodes against each limit, and the replacements an edit may
take with it (Edit cluster's review).

Admins only (``AdminUser``): a policy is an infrastructure object, so a
viewer's ``403`` comes before anything is read (ADR-0067). Kept apart from
``clusters.py`` so that module stays small (ADR-0056).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.schemas import MAX_FILE_BYTES, _In
from wingman_day1.api.v1.visible import cluster_ref
from wingman_day1.application.cluster_policies import ClusterPolicies
from wingman_day1.domain.policy_swaps import SwapReview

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


class SwapChoiceIn(_In):
    """One offer to write: the policy, and the NodePool's index in the edited file."""

    policy: str = Field(min_length=1, max_length=63)
    nodepool: int = Field(ge=0, le=1000)


class SwapsIn(_In):
    """The edited file, and the offers to write (``null``: every offer)."""

    content: str = Field(max_length=MAX_FILE_BYTES)
    chosen: list[SwapChoiceIn] | None = Field(default=None, max_length=200)


class SwapOfferOut(BaseModel):
    """A replacement offered for a NodePool the edit already changes."""

    policy: str
    nodepool: int
    name: str
    replaced: list[str]
    added: list[str]
    network: bool
    """Riskier: a template that does not fit the NICs leaves nodes without network."""


class SwapsOut(BaseModel):
    """``POST /api/day1/clusters/{name}/policy-swaps``."""

    offers: list[SwapOfferOut]
    content: str
    """The edited file with the chosen offers written: what the merge request should hold."""
    flavor: str | None
    """The flavor the cluster follows: no offer, its next version carries the swap."""
    uneditable: list[str]
    """Why the chosen offers could not be written; ``content`` is then the edit as sent."""

    @classmethod
    def of(cls, found: SwapReview) -> SwapsOut:
        """From the review."""
        return cls(
            offers=[
                SwapOfferOut(
                    policy=o.policy,
                    nodepool=o.index,
                    name=o.nodepool,
                    replaced=list(o.replaced),
                    added=list(o.added),
                    network=o.network,
                )
                for o in found.offers
            ],
            content=found.content,
            flavor=found.flavor,
            uneditable=list(found.uneditable),
        )


@router.post("/{name}/policy-swaps")
async def policy_swaps(
    name: str,
    body: SwapsIn,
    context: Context,
    user: AdminUser,
    site: Site = None,
    mce: Mce = None,
) -> SwapsOut:
    """The replacements an edit of the file may take, and the edit with the chosen ones written.

    Nothing is written to GitLab: the review sends the answer's ``content``
    as the edit.
    """
    ref = await cluster_ref(context, user, name, site, mce)
    chosen = None if body.chosen is None else {(c.policy, c.nodepool) for c in body.chosen}
    return SwapsOut.of(await context.cluster_policies.swaps(ref, body.content, chosen=chosen))
