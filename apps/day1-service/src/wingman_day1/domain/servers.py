"""The servers under a hosted cluster, as server-scan reports them (ADR-0038).

server-scan is the platform's record of physical servers, and of the VMs a
KV cluster's own collector reports (``ManagedServer``, ADR-0074). A server's
``cluster_name`` comes from the ``nodes-status`` jobs, and between them they
write either the HostedCluster's name (``ocp4-<clusterName>``) or the bare
``clusterName``, so a cluster's nodes are the servers with either.

Taking a node out is the ``uninstall-server-from-hc`` workflow's job: it owns
the procedure and every check before it. Wingman starts it and shows its run;
the one thing it checks itself is that the server is still one of this
cluster's nodes, so the button acts on what the page showed.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final

from wingman_day1.domain.names import HostedClusterRef

UNINSTALL_HOLDER: Final = "uninstall-server-from-hc"
"""The reservation holder server-scan shows while an uninstall run holds the server."""
UNINSTALL_WORKFLOW_PREFIX: Final = "uninstall-server-from-hc-"
"""The orchestrator's id for an uninstall is this and the server's name, lowercased."""


@dataclass(frozen=True, slots=True)
class ServerRow:
    """One server, from server-scan's fleet rows (``GET /api/v1/servers/rows``)."""

    id: str
    """server-scan's own stable id (``srv_<hex>``); names are not unique."""
    name: str
    state: str
    """``openshift_state``: ``AVAILABLE``, ``INSTALLED`` or ``INSTALLED_TO_INVENTORY``."""
    health: str
    """The overall verdict; ``UNKNOWN`` is not a verdict."""
    serial: str | None = None
    vendor: str | None = None
    model: str | None = None
    site: str | None = None
    cluster_name: str | None = None
    mce: str | None = None
    maintenance: bool = False
    reachable: bool = True
    stale: bool = False
    contested_with: str | None = None
    """The other cluster or MCE also claiming it; ``None`` when uncontested."""
    last_seen_at: datetime | None = None
    reserved_by: str | None = None
    """The reservation's holder while the reservation is held, else ``None``."""
    reserved_for_mce: str | None = None
    """While held: the MCE the reservation names (``mce_cluster``)."""
    reserved_for_infra_env: str | None = None
    """While held: the InfraEnv the reservation names."""
    reserved_until: datetime | None = None
    """While held: when the reservation expires; ``None`` for no expiry."""
    macs: tuple[str, ...] = ()
    """Its NICs' MAC addresses, lowercase."""
    zone: str | None = None
    """The availability zone server-scan places it in (``az1``, lowercase; set by an admin
    since server-scan 7.10.0); ``None`` until one is set. A zoned InfraEnv's pool draw never
    takes a server with none (``infra_env_pools.Pool.draws``, ``server_supply``)."""

    @property
    def contested(self) -> bool:
        """Two clusters' jobs claim it. Shown only: the workflow refuses it."""
        return self.contested_with is not None


@dataclass(frozen=True, slots=True)
class ServerDetail:
    """One server read fresh (``GET /api/v1/servers/{id}``), for the uninstall's one check."""

    id: str
    name: str
    cluster_name: str | None
    """``openshift.cluster_name``."""


MANAGER_SERVERS_LIMIT: Final = 2000
"""The most servers one manager's read takes (ten of server-scan's largest pages); more is
``truncated``. A KV cluster holds at most 40 workers (ADR-0069), so this is far above any."""


@dataclass(frozen=True, slots=True)
class ManagedServer:
    """One server of server-scan's list (``GET /api/v1/servers``), as one manager collects it.

    A KubeVirt collector's servers are the VMs of its KV cluster (ADR-0074): their
    ``openshift`` membership says where each one is now.
    """

    id: str
    name: str
    manager_id: str | None
    state: str
    """``openshift.lifecycle_state``: ``AVAILABLE``, ``INSTALLED`` or ``INSTALLED_TO_INVENTORY``."""
    health: str
    """``health.overall``; ``UNKNOWN`` is not a verdict."""
    site: str | None = None
    cluster_name: str | None = None
    """``openshift.cluster_name``: the cluster it is a node of, as its membership job names it."""
    mce: str | None = None
    """``openshift.mce_name``: the MCE whose Agent it is."""
    contested_with: str | None = None
    maintenance: bool = False
    stale: bool = False
    reachable: bool = True
    last_seen_at: datetime | None = None
    node_name: str | None = None
    """``vm_host.node_name``, the node a VM runs on (on the list since server-scan 7.9.0);
    ``None`` while the VM is stopped."""


@dataclass(frozen=True, slots=True)
class ManagerServers:
    """Every server one manager collects, up to ``MANAGER_SERVERS_LIMIT``."""

    manager_id: str
    servers: tuple[ManagedServer, ...]
    truncated: bool = False
    """server-scan lists more than the limit: only the first are here."""


@dataclass(frozen=True, slots=True)
class RunSummary:
    """One entry of the orchestrator's run list (newest first): which run, and its status."""

    workflow_id: str
    status: str
    """The orchestrator's status, lowercase."""


def run_status(raw: str) -> str:
    """The orchestrator's status as the API shows it: ``RUNNING`` is ``running``."""
    return raw.strip().lower()


def node_cluster_names(hosted: HostedClusterRef) -> frozenset[str]:
    """The two ``cluster_name`` values server-scan may hold for this cluster's nodes."""
    return frozenset({hosted.name, hosted.cluster_name})


def is_node_of(server: ServerDetail, hosted: HostedClusterRef) -> bool:
    """Whether server-scan places ``server`` in this cluster."""
    return server.cluster_name in node_cluster_names(hosted)


def same_server_name(typed: str, actual: str) -> bool:
    """Whether the name typed to confirm is the server's, ignoring case."""
    return typed.strip().casefold() == actual.casefold()


def uninstall_workflow_id(server_name: str) -> str:
    """The orchestrator's id for an uninstall of ``server_name``: one run per server at a time."""
    return f"{UNINSTALL_WORKFLOW_PREFIX}{server_name.lower()}"


def uninstall_run_ids(nodes: Sequence[ServerRow], runs: Iterable[RunSummary]) -> Mapping[str, str]:
    """For each node with an uninstall run, its server id and that run's workflow id.

    A node has one when the orchestrator's run list holds its id, or when
    server-scan shows an uninstall holding it (the list is the newest runs of
    the whole fleet, so an old run may not be in it).
    """
    listed = {run.workflow_id for run in runs}
    found: dict[str, str] = {}
    for node in nodes:
        workflow_id = uninstall_workflow_id(node.name)
        if workflow_id in listed or node.reserved_by == UNINSTALL_HOLDER:
            found[node.id] = workflow_id
    return found
