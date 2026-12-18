"""One cluster and the platform's policies (ADR-0076): its nodes against each limit.

The cluster page shows a cluster's ``cluster-nodes`` against every limit on
it, quietly, and only says more when it is over: a cluster already over is
kept, and may shrink or take any change that does not grow it.
"""

from __future__ import annotations

from dataclasses import dataclass

from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.policies import Measure
from wingman_day1.domain.policy_effects import limits_of, nodes_of


@dataclass(frozen=True, slots=True)
class LimitOnCluster:
    """A ``cluster-nodes`` limit and where the cluster stands against it."""

    policy: str
    maximum: int

    def over(self, nodes: int) -> bool:
        """The cluster has more nodes than the limit allows."""
        return nodes > self.maximum


@dataclass(frozen=True, slots=True)
class ClusterPolicies:
    """What the platform's policies say about one cluster."""

    ref: ClusterRef
    nodes: int | None
    """Its NodePools' replicas, summed; ``None`` when its file does not parse."""
    limits: tuple[LimitOnCluster, ...]


class ClusterPolicyService:
    """One cluster against the policies."""

    def __init__(self, catalog: PolicyCatalog, clusters: ClusterService) -> None:
        """Read the policies through ``catalog`` and the cluster file through ``clusters``."""
        self._catalog = catalog
        self._clusters = clusters

    async def for_cluster(self, ref: ClusterRef) -> ClusterPolicies:
        """The cluster's nodes against every ``cluster-nodes`` limit, by policy name."""
        values = await self._clusters.values(ref)
        limits = limits_of(await self._catalog.policies(), Measure.CLUSTER_NODES)
        return ClusterPolicies(
            ref,
            nodes_of(values) if values is not None else None,
            tuple(LimitOnCluster(p.name, p.spec.limit.maximum) for p in limits if p.spec.limit),
        )
