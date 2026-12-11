"""A KV cluster's VMs, from its own server-scan collector, and where each one is (ADR-0074).

A KV cluster's workers run the VMs the platform's create-vm builds for the
tenants (ADR-0067). The cluster's own KubeVirt collector reports each one to
server-scan under ``mgr_kubevirt_<slug of the cluster's name>``; the name is
the one its nodes are reported under, the HostedCluster's or its bare
``clusterName`` (``domain/kv_vms.py``), so both ids are read, at once, and
the answer says which held VMs. Each VM's membership says where it is now: a
node of a tenant cluster on a Customer MCE, a spare in an MCE's inventory, or
not installed yet; the tenant cluster is matched to its file in the day1
repo when it has one.

Read only, through ``ServerInventory`` and its cache; one read per manager
id, never one per VM (``vm_host``, the node a VM runs on, is shown when the
list carries it, and it does not yet). server-scan failing fails the read
(``ServerScanUnavailableError``): the VMs are then unknown, never none. Only a
KV cluster has VMs: any other cluster is refused.
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from urllib.parse import quote

from wingman_core.domain.cluster_kinds import HostedClusterKind
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.tree import read_tree
from wingman_day1.domain.errors import InvalidInputError
from wingman_day1.domain.kv_vms import (
    KvVm,
    KvVmCounts,
    count_vms,
    known_clusters,
    kv_vms,
    manager_ids,
)
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.servers import MANAGER_SERVERS_LIMIT, ManagerServers
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.repos import RepoReads


@dataclass(frozen=True, slots=True)
class KvClusterVms:
    """The VMs one KV cluster runs, where each one is, and how they were found."""

    cluster: ClusterRef
    hosted_cluster: str
    manager_ids: tuple[str, ...]
    """The collector ids asked: the HostedCluster's name's, then the bare clusterName's."""
    matched: tuple[str, ...]
    """Those server-scan lists at least one server under."""
    truncated: bool
    """An id holds more than ``limit`` servers: only the first are here."""
    limit: int
    vms: tuple[KvVm, ...]
    counts: KvVmCounts
    server_urls: Mapping[str, str]
    """Each VM's page in server-scan's UI, by server id."""


class KvVmService:
    """The VMs of a KV cluster, read from server-scan."""

    def __init__(
        self,
        clusters: ClusterService,
        day1: RepoReads,
        inventory: ServerInventory,
        *,
        naming: HostedClusterNaming,
        ui_url: str,
    ) -> None:
        """Read the day1 repo for names; ``ui_url`` is server-scan's UI, where VM links point."""
        self._clusters = clusters
        self._day1 = day1
        self._inventory = inventory
        self._naming = naming
        self._ui_url = ui_url.rstrip("/")

    async def vms(self, ref: ClusterRef) -> KvClusterVms:
        """The KV cluster's VMs by where they are; ``InvalidInputError`` for any other cluster."""
        if ref.kind is not HostedClusterKind.KV:
            raise InvalidInputError(
                f"cluster {ref.name!r} is not a KV cluster",
                [f"{ref.name} is a tenant's hosted cluster: only a KV cluster runs VMs"],
            )
        hosted = await self._clusters.hosted_cluster(ref)
        ids = manager_ids(hosted)
        reads, tree = await asyncio.gather(self._read(ids), read_tree(self._day1))
        vms = kv_vms(
            (server for read in reads for server in read.servers),
            known_clusters(tree.clusters, self._naming),
        )
        return KvClusterVms(
            cluster=ref,
            hosted_cluster=hosted.name,
            manager_ids=ids,
            matched=tuple(read.manager_id for read in reads if read.servers),
            truncated=any(read.truncated for read in reads),
            limit=MANAGER_SERVERS_LIMIT,
            vms=vms,
            counts=count_vms(vms),
            server_urls={vm.server.id: self._url(vm.server.id) for vm in vms},
        )

    async def _read(self, ids: Sequence[str]) -> list[ManagerServers]:
        """Each id's servers, read at once; any failure fails the read."""
        return list(await asyncio.gather(*(self._inventory.managed_by(i) for i in ids)))

    def _url(self, server_id: str) -> str:
        return f"{self._ui_url}/servers/{quote(server_id, safe='')}"
