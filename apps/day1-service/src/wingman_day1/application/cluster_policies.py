"""One cluster and the platform's policies (ADR-0076): its limits, and the swaps an edit takes.

The cluster page shows a cluster's ``cluster-nodes`` against every limit on
it, quietly, and only says more when it is over: a cluster already over is
kept, and may shrink or take any change that does not grow it.

Edit cluster's review asks which replacements the edit may take with it
(``domain/policy_swaps``): offered only for a NodePool whose machine configs
or tuning the edit already changes, and never for a flavor cluster.

The page also lists the replacements still pending on the cluster, each
with **Apply**: one merge request that swaps it on every NodePool that
lists it, for a cluster no other change will reach before the deadline
(ADR-0076, point 3). A flavor cluster takes it only through its flavor's
next version, so Apply refuses one.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass

from wingman_core.domain.users import User
from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.application.clusters import ClusterFile, ClusterService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.domain.changes import ProvisionResult
from wingman_day1.domain.errors import InvalidInputError
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.policies import Measure, Policy
from wingman_day1.domain.policy_effects import limits_of, nodes_of
from wingman_day1.domain.policy_swaps import SwapOffer, SwapReview, offers_for, review, with_swaps


@dataclass(frozen=True, slots=True)
class LimitOnCluster:
    """A ``cluster-nodes`` limit and where the cluster stands against it."""

    policy: str
    maximum: int

    def over(self, nodes: int) -> bool:
        """The cluster has more nodes than the limit allows."""
        return nodes > self.maximum


@dataclass(frozen=True, slots=True)
class PendingSwap:
    """A replacement the cluster still lists the ``from`` of, and on which NodePools."""

    policy: Policy
    offers: tuple[SwapOffer, ...]
    overdue: bool


@dataclass(frozen=True, slots=True)
class ClusterPolicies:
    """What the platform's policies say about one cluster."""

    ref: ClusterRef
    nodes: int | None
    """Its NodePools' replicas, summed; ``None`` when its file does not parse."""
    limits: tuple[LimitOnCluster, ...]
    pending: tuple[PendingSwap, ...] = ()
    flavor: str | None = None
    """The flavor it follows: a pending swap comes through the flavor's next version."""


class ClusterPolicyService:
    """One cluster against the policies."""

    def __init__(
        self,
        catalog: PolicyCatalog,
        clusters: ClusterService,
        machine_configs: MachineConfigService,
        *,
        clock: Clock = system_clock,
    ) -> None:
        """Read the policies through ``catalog``, the file through ``clusters``, ``mc-files/``."""
        self._catalog = catalog
        self._clusters = clusters
        self._machine_configs = machine_configs
        self._clock = clock

    async def for_cluster(self, ref: ClusterRef) -> ClusterPolicies:
        """The cluster's nodes against every ``cluster-nodes`` limit, and its pending swaps."""
        current = await self._clusters.get(ref)
        policies = await self._catalog.policies()
        limits = limits_of(policies, Measure.CLUSTER_NODES)
        values = current.values
        return ClusterPolicies(
            ref,
            nodes_of(values) if values is not None else None,
            tuple(LimitOnCluster(p.name, p.spec.limit.maximum) for p in limits if p.spec.limit),
            tuple(self._pending(current, policies, await self._machine_configs.catalog())),
            current.provenance.spec_name,
        )

    async def apply(
        self, ref: ClusterRef, name: str, *, user: User, last_commit_id: str | None = None
    ) -> ProvisionResult:
        """Open one merge request that swaps ``name``'s replacement on every NodePool listing it.

        Refused for a flavor cluster (its flavor's next version carries it,
        ADR-0075 point 2), and when no NodePool lists what it replaces. The
        edit passes every check an edit does, guarded by ``last_commit_id``.
        """
        current = await self._clusters.get(ref)
        flavor = current.provenance.spec_name
        if flavor:
            raise InvalidInputError(
                f"cluster {ref.name} follows flavor {flavor}",
                [f"policy {name}: the flavor's next version swaps it; change the flavor instead"],
            )
        policy = (await self._catalog.entry(name)).policy
        catalog = await self._machine_configs.catalog()
        found = self._pending(current, [policy], catalog) if policy is not None else []
        if not found or policy is None:
            raise InvalidInputError(
                f"policy {name} has nothing to replace on cluster {ref.name}",
                [f"no NodePool of {ref.name} lists what policy {name} replaces"],
            )
        pending = found[0]
        content = with_swaps(
            current.content,
            pending.offers,
            [policy],
            cluster_name=current.hosted_cluster.cluster_name,
            catalog=catalog,
        )
        pools = ", ".join(o.nodepool for o in pending.offers)
        replace = policy.spec.replace
        what = f"{replace.source} → {replace.target}" if replace else name
        return await self._clusters.modify(
            ref,
            content,
            user=user,
            summary=(
                f"Apply policy **{name}** to cluster {ref.name}: {what} on {pools}. "
                "Every node of these NodePools rolls."
            ),
            last_commit_id=last_commit_id,
            title_extra=f"to policy {name}",
        )

    def _pending(
        self, current: ClusterFile, policies: list[Policy], catalog: MachineConfigCatalog
    ) -> list[PendingSwap]:
        """Each replacement still pending on the file, with the NodePools it would change."""
        if current.values is None:
            return []
        today = self._clock().date()
        found: list[PendingSwap] = []
        for policy in policies:
            replace = policy.spec.replace
            if replace is None:
                continue
            offers = offers_for(
                [policy],
                None,
                current.values,
                cluster_name=current.hosted_cluster.cluster_name,
                catalog=catalog,
            )
            if offers:
                found.append(PendingSwap(policy, tuple(offers), replace.overdue(today)))
        return found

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
            return SwapReview((), content, flavor=flavor)  # its flavor carries the swap
        policies = [p for p in await self._catalog.policies() if p.spec.replace is not None]
        return review(
            content,
            current.values,
            policies,
            chosen=chosen,
            cluster_name=current.hosted_cluster.cluster_name,
            catalog=await self._machine_configs.catalog(),
        )
