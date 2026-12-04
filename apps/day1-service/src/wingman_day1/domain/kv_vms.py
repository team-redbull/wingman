"""The VMs a KV cluster runs for the tenants, and where each one is now (ADR-0074).

A KV cluster's bare-metal workers run KubeVirt. The platform's create-vm
builds each VM on one (``ocp-<flavor>-kv<cpu>-<site>-<serial>``), the KV
cluster's own server-scan collector lists it, add-server-to-mce installs it
into a Customer MCE's InfraEnv, and herzi hands it to a tenant cluster's
NodePool. server-scan's membership jobs then say where it is, as for any
server:

| server-scan's state | Where the VM is (``VmPlace``) |
|---|---|
| ``INSTALLED`` | A node of the tenant cluster ``cluster_name``, on the Customer MCE ``mce_name`` |
| ``INSTALLED_TO_INVENTORY`` | A spare Agent in the Customer MCE ``mce_name``'s inventory |
| anything else (``AVAILABLE``) | Created, not installed into any MCE yet |

**Which collector.** Each KV cluster runs its own collector, and every VM it
reports carries ``manager_id`` ``mgr_kubevirt_<slug>``: the slug is the
collector's cluster name, lowercased, every run of characters outside
``[a-z0-9-]`` one ``-``, edge dashes dropped (server-scan's
``kubevirt_cluster_slug``, :func:`kubevirt_cluster_slug` here). That name
must be the one the cluster's own nodes are reported under, which is either
the HostedCluster's name or its bare ``clusterName`` (``servers.py``), so both
ids are asked (:func:`manager_ids`).

**Its size** is in its name (:func:`vm_size`): ``kv<cpu>`` is ``<cpu>`` vCPUs
and ``<cpu> * 7.5`` GiB of memory, as create-vm builds it.

What it follows upstream, and at which version: docs/integrations/server-scan.yaml.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_day1.domain.inventory import INSTALLED_STATE
from wingman_day1.domain.mce_capacity import SPARE_STATE
from wingman_day1.domain.names import HostedClusterNaming, HostedClusterRef
from wingman_day1.domain.node_types import parse_server
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.servers import ManagedServer

KUBEVIRT_MANAGER_PREFIX: Final = "mgr_kubevirt_"
"""server-scan's manager id of one KV cluster's collector, before the cluster's slug."""
VM_SIZE_PREFIX: Final = "kv"
"""A VM's size in its name: ``kv`` and its vCPUs (``kv32``)."""
GIB_PER_VCPU: Final = 7.5
"""Memory create-vm gives a VM per vCPU, in GiB."""
_NOT_SLUG = re.compile(r"[^a-z0-9-]+")


class VmPlace(StrEnum):
    """Where a KV cluster's VM is now, from server-scan's membership."""

    IN_CLUSTER = "in_cluster"
    SPARE = "spare"
    NOT_INSTALLED = "not_installed"


_PLACE_ORDER: Final = {VmPlace.IN_CLUSTER: 0, VmPlace.SPARE: 1, VmPlace.NOT_INSTALLED: 2}


@dataclass(frozen=True, slots=True)
class VmSize:
    """A VM's size from its name: ``c200`` ``kv32`` is 32 vCPUs and 240 GiB."""

    flavor: str
    size: str
    cpus: int
    memory_gib: float


@dataclass(frozen=True, slots=True)
class KvVm:
    """One VM of a KV cluster: server-scan's record, where it is, its size and its cluster."""

    server: ManagedServer
    place: VmPlace
    size: VmSize | None
    """``None`` for a name off the convention."""
    cluster: ClusterRef | None
    """The tenant cluster's file in Wingman, when one is named as server-scan names it."""

    @property
    def mce(self) -> str | None:
        """The Customer MCE it is in (a node or a spare); ``None`` before it is installed."""
        return None if self.place is VmPlace.NOT_INSTALLED else self.server.mce

    @property
    def cluster_name(self) -> str | None:
        """The tenant cluster, as server-scan names it; ``None`` unless it is a node of one."""
        return self.server.cluster_name if self.place is VmPlace.IN_CLUSTER else None


@dataclass(frozen=True, slots=True)
class MceCount:
    """One Customer MCE's share of a KV cluster's VMs."""

    mce: str
    in_clusters: int
    spares: int
    clusters: int
    """The tenant clusters its VMs are nodes of."""


@dataclass(frozen=True, slots=True)
class ClusterCount:
    """One tenant cluster's VMs from this KV cluster."""

    cluster: str
    mce: str | None
    vms: int


@dataclass(frozen=True, slots=True)
class KvVmCounts:
    """A KV cluster's VMs counted by where they are."""

    total: int
    in_clusters: int
    spares: int
    not_installed: int
    clusters: int
    mces: int
    by_mce: tuple[MceCount, ...]
    by_cluster: tuple[ClusterCount, ...]


def kubevirt_cluster_slug(cluster_name: str) -> str:
    """A cluster name as server-scan puts it in a KubeVirt manager id; ``""`` when none is left."""
    return _NOT_SLUG.sub("-", cluster_name.strip().lower()).strip("-")


def kubevirt_manager_id(cluster_name: str) -> str | None:
    """``mgr_kubevirt_<slug>``: the manager id of the collector named ``cluster_name``."""
    slug = kubevirt_cluster_slug(cluster_name)
    return f"{KUBEVIRT_MANAGER_PREFIX}{slug}" if slug else None


def manager_ids(hosted: HostedClusterRef) -> tuple[str, ...]:
    """The ids the KV cluster's collector may report under: HostedCluster's, then clusterName's."""
    ids = (kubevirt_manager_id(name) for name in (hosted.name, hosted.cluster_name))
    return tuple(dict.fromkeys(i for i in ids if i is not None))


def vm_size(name: str) -> VmSize | None:
    """``ocp-c200-kv32-site1-k7q2m9xd`` is a ``c200`` of 32 vCPUs and 240 GiB; else ``None``."""
    parsed = parse_server(name)
    if parsed is None or not parsed.size.startswith(VM_SIZE_PREFIX):
        return None
    cpus = int(parsed.size.removeprefix(VM_SIZE_PREFIX))
    return VmSize(parsed.flavor, parsed.size, cpus, cpus * GIB_PER_VCPU)


def place_of(server: ManagedServer) -> VmPlace:
    """Where server-scan's membership puts it; a state it adds later reads as not installed."""
    if server.state == INSTALLED_STATE:
        return VmPlace.IN_CLUSTER
    if server.state == SPARE_STATE:
        return VmPlace.SPARE
    return VmPlace.NOT_INSTALLED


def known_clusters(
    refs: Iterable[ClusterRef], naming: HostedClusterNaming
) -> Mapping[str, ClusterRef]:
    """Each name server-scan may give a cluster file's nodes, to that file; a shared name to none.

    A file's nodes are reported under its HostedCluster's name or its bare
    ``clusterName`` (``servers.node_cluster_names``), each from its stem as the
    chart derives them; a ``clusterName`` key in the file is not read here.
    """
    found: dict[str, set[ClusterRef]] = {}
    for ref in refs:
        hosted = naming.for_file(ref.name)
        for name in {ref.name, hosted.name, hosted.cluster_name}:
            found.setdefault(name, set()).add(ref)
    return {name: next(iter(owners)) for name, owners in found.items() if len(owners) == 1}


def kv_vms(
    servers: Iterable[ManagedServer], clusters: Mapping[str, ClusterRef]
) -> tuple[KvVm, ...]:
    """Each server as a VM where it is, once per id: nodes, then spares, then the rest.

    Within a place they go by MCE, cluster (its file's name when known) and name; ``clusters`` is
    :func:`known_clusters` of the day1 repo.
    """
    unique = {server.id: server for server in servers}
    vms = []
    for server in unique.values():
        place = place_of(server)
        named = server.cluster_name if place is VmPlace.IN_CLUSTER else None
        cluster = clusters.get(named) if named else None
        vms.append(KvVm(server, place, vm_size(server.name), cluster))
    return tuple(sorted(vms, key=_order))


def count_vms(vms: Iterable[KvVm]) -> KvVmCounts:
    """How many VMs are where: in all, per place, per Customer MCE and per tenant cluster."""
    listed = tuple(vms)
    places = Counter(vm.place for vm in listed)
    by_cluster = Counter((vm.cluster_name, vm.mce) for vm in listed if vm.cluster_name is not None)
    mces = sorted({vm.mce for vm in listed if vm.mce is not None})
    return KvVmCounts(
        total=len(listed),
        in_clusters=places[VmPlace.IN_CLUSTER],
        spares=places[VmPlace.SPARE],
        not_installed=places[VmPlace.NOT_INSTALLED],
        clusters=len({name for name, _ in by_cluster}),
        mces=len(mces),
        by_mce=tuple(_mce_count(mce, listed) for mce in mces),
        by_cluster=tuple(
            ClusterCount(name, mce, vms)
            for (name, mce), vms in sorted(
                by_cluster.items(), key=lambda i: (i[0][1] or "", i[0][0])
            )
        ),
    )


def _mce_count(mce: str, vms: tuple[KvVm, ...]) -> MceCount:
    mine = [vm for vm in vms if vm.mce == mce]
    return MceCount(
        mce=mce,
        in_clusters=sum(1 for vm in mine if vm.place is VmPlace.IN_CLUSTER),
        spares=sum(1 for vm in mine if vm.place is VmPlace.SPARE),
        clusters=len({vm.cluster_name for vm in mine if vm.cluster_name is not None}),
    )


def _order(vm: KvVm) -> tuple[int, str, str, str]:
    cluster = vm.cluster.name if vm.cluster else vm.cluster_name
    return (_PLACE_ORDER[vm.place], vm.mce or "￿", cluster or "", vm.server.name)
