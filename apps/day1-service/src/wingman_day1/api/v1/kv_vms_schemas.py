"""The body of ``/clusters/{name}/kv-vms``: the VMs a KV cluster runs (ADR-0074).

The shape is docs/notes/2026-12-04-kv-cluster-vms-api.md's.
"""

from __future__ import annotations

from pydantic import BaseModel

from wingman_day1.api.v1.schemas import _iso
from wingman_day1.application.kv_vms import KvClusterVms
from wingman_day1.domain.kv_vms import ClusterCount, KvVm, KvVmCounts, MceCount, VmSize
from wingman_day1.domain.paths import ClusterRef


class ClusterRefOut(BaseModel):
    """A cluster file in the day1 repo: what Wingman's cluster page opens."""

    name: str
    site: str
    mce: str

    @classmethod
    def of(cls, ref: ClusterRef) -> ClusterRefOut:
        """From the domain."""
        return cls(name=ref.name, site=ref.site, mce=ref.mce)


class VmSizeOut(BaseModel):
    """A VM's size from its name."""

    flavor: str
    size: str
    cpus: int
    memory_gib: float

    @classmethod
    def of(cls, size: VmSize) -> VmSizeOut:
        """From the domain."""
        return cls(flavor=size.flavor, size=size.size, cpus=size.cpus, memory_gib=size.memory_gib)


class KvVmOut(BaseModel):
    """One VM: server-scan's record of it, and where it is."""

    id: str
    name: str
    url: str
    """Its page in server-scan's UI."""
    place: str
    """``in_cluster``, ``spare`` or ``not_installed``."""
    state: str
    """server-scan's ``lifecycle_state``."""
    cluster: str | None
    """The tenant cluster it is a node of, as server-scan names it."""
    cluster_ref: ClusterRefOut | None
    """That cluster's file in the day1 repo, when there is one."""
    mce: str | None
    """The Customer MCE it is in: as a node or a spare."""
    size: VmSizeOut | None
    health: str
    maintenance: bool
    stale: bool
    reachable: bool
    contested: bool
    contested_with: str | None
    node: str | None
    """The KV cluster's node it runs on, from server-scan's list; null while the VM is stopped."""
    last_seen_at: str | None

    @classmethod
    def of(cls, vm: KvVm, url: str) -> KvVmOut:
        """From the domain."""
        server = vm.server
        return cls(
            id=server.id,
            name=server.name,
            url=url,
            place=vm.place.value,
            state=server.state,
            cluster=vm.cluster_name,
            cluster_ref=ClusterRefOut.of(vm.cluster) if vm.cluster else None,
            mce=vm.mce,
            size=VmSizeOut.of(vm.size) if vm.size else None,
            health=server.health,
            maintenance=server.maintenance,
            stale=server.stale,
            reachable=server.reachable,
            contested=server.contested_with is not None,
            contested_with=server.contested_with,
            node=server.node_name,
            last_seen_at=_iso(server.last_seen_at),
        )


class MceCountOut(BaseModel):
    """One Customer MCE's share."""

    mce: str
    in_clusters: int
    spares: int
    clusters: int

    @classmethod
    def of(cls, count: MceCount) -> MceCountOut:
        """From the domain."""
        return cls(
            mce=count.mce,
            in_clusters=count.in_clusters,
            spares=count.spares,
            clusters=count.clusters,
        )


class ClusterCountOut(BaseModel):
    """One tenant cluster's VMs."""

    cluster: str
    mce: str | None
    vms: int

    @classmethod
    def of(cls, count: ClusterCount) -> ClusterCountOut:
        """From the domain."""
        return cls(cluster=count.cluster, mce=count.mce, vms=count.vms)


class KvVmCountsOut(BaseModel):
    """The VMs counted by where they are."""

    total: int
    in_clusters: int
    spares: int
    not_installed: int
    clusters: int
    mces: int
    by_mce: list[MceCountOut]
    by_cluster: list[ClusterCountOut]

    @classmethod
    def of(cls, counts: KvVmCounts) -> KvVmCountsOut:
        """From the domain."""
        return cls(
            total=counts.total,
            in_clusters=counts.in_clusters,
            spares=counts.spares,
            not_installed=counts.not_installed,
            clusters=counts.clusters,
            mces=counts.mces,
            by_mce=[MceCountOut.of(c) for c in counts.by_mce],
            by_cluster=[ClusterCountOut.of(c) for c in counts.by_cluster],
        )


class KvClusterVmsOut(BaseModel):
    """``GET /clusters/{name}/kv-vms``."""

    cluster: str
    hosted_cluster: str
    manager_ids: list[str]
    """The KubeVirt collector ids asked: the HostedCluster's name's, then the clusterName's."""
    matched: list[str]
    """Those server-scan lists a VM under."""
    limit: int
    truncated: bool
    counts: KvVmCountsOut
    vms: list[KvVmOut]

    @classmethod
    def of(cls, found: KvClusterVms) -> KvClusterVmsOut:
        """From the use case."""
        return cls(
            cluster=found.cluster.name,
            hosted_cluster=found.hosted_cluster,
            manager_ids=list(found.manager_ids),
            matched=list(found.matched),
            limit=found.limit,
            truncated=found.truncated,
            counts=KvVmCountsOut.of(found.counts),
            vms=[KvVmOut.of(vm, found.server_urls[vm.server.id]) for vm in found.vms],
        )
