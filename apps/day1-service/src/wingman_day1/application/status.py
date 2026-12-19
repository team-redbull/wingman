"""Live status, InfraEnvs and node types, read from the MCE hubs (``CLUSTER_STATUS_ENABLED``).

The HostedCluster is ``ocp4-<clusterName>`` in ``hcp-<clusterName>``,
where ``clusterName`` is the file's own ``clusterName`` key or, by default,
the file stem with the deployment's prefix stripped (ADR-0015). The legacy
service looked for a HostedCluster named after the full stem, which the
chart never creates.

A hub that cannot be read gives a status with ``error`` set, never an empty
healthy one. The hub reads are cached for a few seconds and shared by every
user (ADR-0041), so many open pages are not many reads of the MCE.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence

from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.tree import Day1Tree
from wingman_day1.domain import agent_zones
from wingman_day1.domain.errors import AmbiguousNameError, HubError, ResourceNotFoundError
from wingman_day1.domain.names import HostedClusterNaming, HostedClusterRef
from wingman_day1.domain.node_types import NodeType, node_types
from wingman_day1.domain.status import LiveStatus, live_status
from wingman_day1.domain.used_agents import HERZI_LABEL
from wingman_day1.ports.hub import HubApi

Sleep = Callable[[float], Awaitable[None]]


class StatusService:
    """Read HostedClusters, NodePools and InfraEnvs from the hubs."""

    def __init__(
        self,
        hub: HubApi,
        clusters: ClusterService,
        *,
        naming: HostedClusterNaming,
        infraenv_namespace: str | None,
        infra_envs: HubApi | None = None,
        used_agent_labels: Sequence[str] = (HERZI_LABEL,),
    ) -> None:
        """``infraenv_namespace`` ``None`` lists InfraEnvs across the whole hub.

        ``infra_envs`` reads the InfraEnvs (a cached ``hub``, ADR-0040); live
        status always reads ``hub`` itself. A free Agent carrying one of
        ``used_agent_labels`` (``WorkflowKeys.used_agent_labels``, as placement's)
        is no spare.
        """
        self._hub = hub
        self._infra_env_hub = infra_envs or hub
        self._clusters = clusters
        self._naming = naming
        self._infraenv_namespace = infraenv_namespace
        self._used_labels = tuple(used_agent_labels)

    async def hosted_cluster_of(
        self, name: str, mce: str, *, tree: Day1Tree | None = None
    ) -> HostedClusterRef:
        """The HostedCluster a cluster file renders; derived from the name when not merged yet.

        The file is found in ``tree`` (else in a new listing) and read without
        its history (ADR-0041's 2026-12-19 amendment).
        """
        try:
            ref = await self._clusters.locate(name, mce=mce, tree=tree)
            return await self._clusters.hosted_cluster(ref)
        except (ResourceNotFoundError, AmbiguousNameError):
            return self._naming.for_file(name)

    async def status(self, name: str, mce: str, *, tree: Day1Tree | None = None) -> LiveStatus:
        """One cluster's live status; hub failures land in ``error``. ``tree``: as above."""
        target = await self.hosted_cluster_of(name, mce, tree=tree)
        try:
            hosted = await self._hub.hosted_cluster(
                mce, namespace=target.namespace, name=target.name
            )
        except HubError as exc:
            return LiveStatus(
                cluster_name=name,
                hosted_cluster=target.name,
                namespace=target.namespace,
                error=f"{type(exc).__name__.removesuffix('Error')}: {exc}",
            )
        try:
            pools = await self._hub.node_pools(mce, namespace=target.namespace)
        except HubError as exc:
            return live_status(name, hosted, [], node_pool_error=str(exc))
        return live_status(name, hosted, pools)

    async def statuses(
        self, clusters: Sequence[tuple[str, str]], *, tree: Day1Tree | None = None
    ) -> dict[str, LiveStatus]:
        """Many ``(name, mce)`` at once; every one gets an entry, failed or not.

        Every file is found in one listing: ``tree``, the caller's, else one read here.
        """
        listing = tree if tree is not None else await self._clusters.tree()
        results = await asyncio.gather(
            *(self.status(name, mce, tree=listing) for name, mce in clusters)
        )
        return {status.cluster_name: status for status in results}

    async def infra_envs(self, mce: str) -> list[str]:
        """InfraEnv names on an MCE; errors propagate (the form falls back to free text)."""
        found = await self._infra_env_hub.infra_envs(mce, namespace=self._infraenv_namespace)
        return [infra_env.name for infra_env in found]

    async def node_types(self, mce: str, *, zone_label_split: bool = False) -> tuple[NodeType, ...]:
        """The node types an MCE's InfraEnvs make, with their zones (ADR-0072); errors propagate.

        Each zone says its spares, the free Agents kept for repairs (never a
        used one, which herzi retires), read in one list of every InfraEnv's
        Agents through the live read's short cache (counts change); a failed
        list leaves them unknown. With
        ``zone_label_split`` (ADR-0073) each InfraEnv off the convention is
        split by the zone labels its Agents carry, counted per zone: a failed
        list then fails the read, as the split needs it.
        """
        found = node_types(
            await self._infra_env_hub.infra_envs(mce, namespace=self._infraenv_namespace)
        )
        split = zone_label_split and bool(agent_zones.to_split(found))
        names = sorted({zone.infra_env for t in found for zone in t.zones})
        try:
            agents = await self._hub.infra_env_agents(
                mce, infra_envs=names, namespace=self._infraenv_namespace
            )
        except HubError:
            if split:
                raise
            return found
        used = self._used_labels
        zoned = agent_zones.split(found, agents, used_labels=used) if split else found
        return agent_zones.with_spares(zoned, agents, used_labels=used)

    async def watch(
        self, name: str, mce: str, *, interval: float, sleep: Sleep = asyncio.sleep
    ) -> AsyncIterator[LiveStatus]:
        """A status now and then every ``interval`` seconds, until the consumer stops."""
        while True:
            yield await self.status(name, mce)
            await sleep(interval)
