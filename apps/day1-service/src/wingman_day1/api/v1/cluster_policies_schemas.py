"""The bodies of ``/api/day1/clusters/{name}/policies`` and ``/policy-swaps`` (ADR-0076)."""

from __future__ import annotations

from pydantic import BaseModel, Field

from wingman_day1.api.v1.schemas import MAX_FILE_BYTES, _In
from wingman_day1.application.cluster_policies import ClusterPolicies, PendingSwap
from wingman_day1.domain.policy_swaps import SwapOffer, SwapReview


class ClusterLimitOut(BaseModel):
    """A ``cluster-nodes`` limit on the cluster."""

    policy: str
    max: int
    over: bool
    """The cluster has more nodes than it allows: kept, and it cannot grow."""


class SwapOfferOut(BaseModel):
    """A replacement for one NodePool: offered with an edit, or pending on the cluster."""

    policy: str
    nodepool: int
    name: str
    replaced: list[str]
    added: list[str]
    network: bool
    """Riskier: a template that does not fit the NICs leaves nodes without network."""

    @classmethod
    def of(cls, offer: SwapOffer) -> SwapOfferOut:
        """From the domain's offer."""
        return cls(
            policy=offer.policy,
            nodepool=offer.index,
            name=offer.nodepool,
            replaced=list(offer.replaced),
            added=list(offer.added),
            network=offer.network,
        )


class PendingSwapOut(BaseModel):
    """A replacement the cluster still lists the ``from`` of."""

    policy: str
    source: str
    """What it replaces, in a few words: the config, or the hardware types."""
    target: str
    deadline: str | None
    overdue: bool
    network: bool
    nodepools: list[SwapOfferOut]

    @classmethod
    def of(cls, pending: PendingSwap) -> PendingSwapOut:
        """From the use case."""
        replace = pending.policy.spec.replace
        deadline = replace.deadline if replace else None
        return cls(
            policy=pending.policy.name,
            source=replace.source if replace else "",
            target=replace.target if replace else "",
            deadline=deadline.isoformat() if deadline else None,
            overdue=pending.overdue,
            network=bool(replace and replace.network_config),
            nodepools=[SwapOfferOut.of(o) for o in pending.offers],
        )


class ClusterPoliciesOut(BaseModel):
    """``GET /api/day1/clusters/{name}/policies``."""

    cluster: str
    nodes: int | None
    """Its NodePools' replicas, summed as the chart renders them; ``None``: no parse."""
    limits: list[ClusterLimitOut]
    pending: list[PendingSwapOut] = Field(default_factory=list)
    """The replacements still pending on it, each with **Apply** (a flavor cluster: its flavor)."""
    flavor: str | None = None
    """The flavor it follows: a pending replacement comes through the flavor's next version."""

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
            pending=[PendingSwapOut.of(p) for p in found.pending],
            flavor=found.flavor,
        )


class SwapChoiceIn(_In):
    """One offer to write: the policy, and the NodePool's index in the edited file."""

    policy: str = Field(min_length=1, max_length=63)
    nodepool: int = Field(ge=0, le=1000)


class SwapsIn(_In):
    """The edited file, and the offers to write (``null``: every offer)."""

    content: str = Field(max_length=MAX_FILE_BYTES)
    chosen: list[SwapChoiceIn] | None = Field(default=None, max_length=200)


class ApplyIn(_In):
    """The commit the cluster file was read at: the merge request is refused if it moved."""

    last_commit_id: str | None = Field(default=None, min_length=7, max_length=64)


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
            offers=[SwapOfferOut.of(o) for o in found.offers],
            content=found.content,
            flavor=found.flavor,
            uneditable=list(found.uneditable),
        )
