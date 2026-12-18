"""One cluster and the platform's policies (ADR-0076): its limits, and the swaps an edit takes.

The cluster page shows a cluster's ``cluster-nodes`` against every limit on
it, quietly, and only says more when it is over: a cluster already over is
kept, and may shrink or take any change that does not grow it.

Edit cluster's review asks which replacements the edit may take with it
(``domain/policy_swaps``): offered only for a NodePool whose machine configs
or tuning the edit already changes, and never for a flavor cluster.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass

from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.policies import Measure
from wingman_day1.domain.policy_effects import limits_of, nodes_of
from wingman_day1.domain.policy_swaps import SwapReview, review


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

    def __init__(
        self,
        catalog: PolicyCatalog,
        clusters: ClusterService,
        machine_configs: MachineConfigService,
    ) -> None:
        """Read the policies through ``catalog``, the file through ``clusters``, ``mc-files/``."""
        self._catalog = catalog
        self._clusters = clusters
        self._machine_configs = machine_configs

    async def for_cluster(self, ref: ClusterRef) -> ClusterPolicies:
        """The cluster's nodes against every ``cluster-nodes`` limit, by policy name."""
        values = await self._clusters.values(ref)
        limits = limits_of(await self._catalog.policies(), Measure.CLUSTER_NODES)
        return ClusterPolicies(
            ref,
            nodes_of(values) if values is not None else None,
            tuple(LimitOnCluster(p.name, p.spec.limit.maximum) for p in limits if p.spec.limit),
        )

    async def swaps(
        self, ref: ClusterRef, content: str, *, chosen: Collection[tuple[str, int]] | None
    ) -> SwapReview:
        """The replacements an edit of the file to ``content`` may take, and the text with them.

        ``chosen``: ``(policy, NodePool index)`` pairs to write; ``None``, every
        offer. A flavor cluster (its header names a flavor) is offered none.
        """
        current = await self._clusters.get(ref)
        flavor = current.provenance.spec_name
        if flavor:
            return SwapReview((), content, flavor=flavor)
        policies = [p for p in await self._catalog.policies() if p.spec.replace is not None]
        return review(
            content,
            current.values,
            policies,
            chosen=chosen,
            cluster_name=current.hosted_cluster.cluster_name,
            catalog=await self._machine_configs.catalog(),
        )
