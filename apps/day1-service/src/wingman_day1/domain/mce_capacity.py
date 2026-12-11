"""What an MCE has room for: free pods, each server pool's InfraEnvs and spares (ADR-0050).

**Free pods** are counted on the MCE's workers only (the user, 2026-11-12: a
production MCE has three masters, three infra nodes that run HAProxy and are
tainted so nothing is scheduled there, and its workers). A node is left out,
by the first reason that applies, when it has a control-plane (master) role,
has the infra role, is not Ready, is cordoned, or has a ``NoSchedule`` or
``NoExecute`` taint. Free pods are the remaining nodes'
``status.allocatable.pods``, less the pods bound to them that are not
``Succeeded`` or ``Failed``: what the scheduler counts against a node's limit.

**Each server pool's InfraEnvs** (ADR-0050's 2026-12-04 amendment): for every
InfraEnv the new cluster's nodepools name, whether the MCE has it. A new
cluster's nodes are servers herzi installs from server-scan, never the MCE's
free Agents, which it keeps to repair its clusters (the user, 2026-12-03:
"the nodes that are inside the inventory are for repair"). An MCE without the
InfraEnv would leave the NodePool waiting for ever, so it is not a candidate.

**Spares**, for information, said "available servers" (the user, 2026-12-05):
the MCE's free Agents in those InfraEnvs (the
Agent provider's rule, as in the nodes view: ``node_pools.why_not_free``),
each joined to its server in server-scan (``node_pools.ServerFinder``) and
counted healthy when that server is usable. A free Agent that carries a
used-Agent label (``used_agents``: herzi's, or the
deployment's excluded labels) is no spare: the new cluster's NodePools exclude
it and herzi removes it; it is counted apart (``used``).

A nodepool's **server pool** is the InfraEnvs it draws from: one InfraEnv, a
zone of a node type (``r760-mtl-az1``, ADR-0072), or several (ADR-0064,
``a + b``).

**Spare servers** come from server-scan's fleet rows: a row in
``INSTALLED_TO_INVENTORY`` registered to the MCE is in no cluster, and the
MCE keeps it to repair a cluster. A *usable* one is also out of maintenance,
reachable, not stale, neither ``CRITICAL`` nor ``UNKNOWN``, and not
contested. An MCE server-scan never names is unknown, never zero.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_day1.domain.agent_servers import ServerFinder
from wingman_day1.domain.free_agents import why_not_free
from wingman_day1.domain.machines import AgentObservation
from wingman_day1.domain.servers import ServerRow
from wingman_day1.domain.used_agents import used_label

CONTROL_PLANE_ROLES: Final = (
    "node-role.kubernetes.io/master",
    "node-role.kubernetes.io/control-plane",
)
"""The node labels that make a node a control-plane node, whatever their value."""
INFRA_ROLE: Final = "node-role.kubernetes.io/infra"
"""The node label of an infra node (the MCE's HAProxy), whatever its value."""
BLOCKING_TAINTS: Final = frozenset({"NoSchedule", "NoExecute"})
"""Taint effects that keep pods off a node (``PreferNoSchedule`` only discourages)."""
SPARE_STATE: Final = "INSTALLED_TO_INVENTORY"
"""server-scan's ``openshift_state`` of a server registered to an MCE and in no cluster."""
UNUSABLE_HEALTH: Final = frozenset({"CRITICAL", "UNKNOWN"})
POOL_SEPARATOR: Final = " + "
"""Joins the InfraEnvs of a server pool that has several, sorted (ADR-0064)."""


@dataclass(frozen=True, slots=True)
class NodeObservation:
    """One node of an MCE (``/api/v1/nodes``), as far as free pods need it."""

    name: str
    ready: bool
    """Its ``Ready`` condition is ``True``."""
    unschedulable: bool
    """``spec.unschedulable``: cordoned."""
    control_plane: bool
    """It carries a master or control-plane role label."""
    allocatable_pods: int
    """``status.allocatable.pods``; 0 when the node reports none."""
    infra: bool = False
    """It carries the infra role label."""
    tainted: bool = False
    """It has a ``NoSchedule`` or ``NoExecute`` taint."""


@dataclass(frozen=True, slots=True)
class ExcludedNodes:
    """How many nodes were left out of the free pods, by the first reason that applies."""

    control_plane: int = 0
    not_ready: int = 0
    unschedulable: int = 0
    infra: int = 0
    tainted: int = 0


@dataclass(frozen=True, slots=True)
class FreePods:
    """An MCE's free pods and how they were counted."""

    allocatable: int
    """The counted nodes' allocatable pods, summed."""
    used: int
    """Pods that are not ``Succeeded`` or ``Failed``, on the counted nodes."""
    nodes_counted: int
    excluded: ExcludedNodes

    @property
    def free(self) -> int:
        """Allocatable less used, never below zero."""
        return max(0, self.allocatable - self.used)


def counted(node: NodeObservation) -> bool:
    """Whether a node's pods count: a Ready, schedulable, untainted worker."""
    return exclusion(node) is None


def exclusion(node: NodeObservation) -> str | None:
    """Why a node's pods do not count, by the first reason that applies; ``None`` when they do."""
    for reason, applies in (
        ("control_plane", node.control_plane),
        ("infra", node.infra),
        ("not_ready", not node.ready),
        ("unschedulable", node.unschedulable),
        ("tainted", node.tainted),
    ):
        if applies:
            return reason
    return None


def free_pods(nodes: Iterable[NodeObservation], pods_per_node: Mapping[str, int]) -> FreePods:
    """The free pods on the counted nodes, given the non-terminal pods bound to each node."""
    allocatable = used = kept = 0
    excluded: dict[str, int] = {}
    for node in nodes:
        reason = exclusion(node)
        if reason is not None:
            excluded[reason] = excluded.get(reason, 0) + 1
            continue
        kept += 1
        allocatable += node.allocatable_pods
        used += pods_per_node.get(node.name, 0)
    return FreePods(
        allocatable=allocatable,
        used=used,
        nodes_counted=kept,
        excluded=ExcludedNodes(**excluded),
    )


@dataclass(frozen=True, slots=True)
class SpareServers:
    """An MCE's spare servers in server-scan: every one, and those that could be used now."""

    total: int
    usable: int


def usable(row: ServerRow) -> bool:
    """A spare that could repair a cluster now: nothing about it says it cannot."""
    return (
        not row.maintenance
        and row.reachable
        and not row.stale
        and row.health not in UNUSABLE_HEALTH
        and not row.contested
    )


def spare_servers(rows: Iterable[ServerRow], scan_name: str) -> SpareServers | None:
    """The spare servers of the MCE server-scan calls ``scan_name``; ``None`` when it names none.

    server-scan's ``mce_name`` is matched exactly. An MCE that no row names,
    in any state, is unknown to server-scan: its spare count is unknown, not 0.
    """
    named = [row for row in rows if row.mce == scan_name]
    if not named:
        return None
    spare = [row for row in named if row.state == SPARE_STATE]
    return SpareServers(total=len(spare), usable=sum(1 for row in spare if usable(row)))


# ── Each server pool: its InfraEnvs on the MCE, and their spares ────────────────────


class Supply(StrEnum):
    """Whether an MCE has the InfraEnvs of one server pool the new cluster's nodepools name."""

    PRESENT = "pass"
    MISSING = "fail"
    UNKNOWN = "unknown"


def server_pool(infra_envs: Iterable[str]) -> str:
    """The server pool of a nodepool that draws from ``infra_envs``: ``a``, or ``a + b``, sorted."""
    return POOL_SEPARATOR.join(sorted(set(infra_envs)))


def infra_envs_in(node: str) -> tuple[str, ...]:
    """The InfraEnvs of a server pool."""
    return tuple(node.split(POOL_SEPARATOR))


@dataclass(frozen=True, slots=True)
class PoolSupply:
    """One server pool (InfraEnvs) on one MCE: whether the MCE has it, its nodes and its spares."""

    infra_env: str
    """The server pool: one InfraEnv, or several joined by `` + `` (ADR-0064)."""
    needed: int
    """The new cluster's nodes in it: servers herzi installs, never its spares."""
    free_agents: int | None
    """Its spares: free Agents in its InfraEnvs, kept for repairs; ``None`` when the MCE's
    Agents could not be read."""
    healthy: int | None
    """Of those, the ones whose server-scan server is usable; ``None`` without server-scan."""
    not_in_server_scan: int = 0
    """Free Agents server-scan has no server for: neither healthy nor not."""
    health_checked: bool = True
    """``False`` when this deployment has no server-scan: free Agents are counted as they are."""
    used: int = 0
    """Free Agents left out: they carry a used-Agent label, and herzi removes them."""
    missing: tuple[str, ...] | None = ()
    """Its InfraEnvs the MCE does not have; ``None`` when the MCE's InfraEnvs could not be read."""

    @property
    def infra_envs(self) -> tuple[str, ...]:
        """The InfraEnvs it names."""
        return infra_envs_in(self.infra_env)

    @property
    def status(self) -> Supply:
        """Present when the MCE has every one of its InfraEnvs; unknown (never picked) unread."""
        if self.missing is None:
            return Supply.UNKNOWN
        return Supply.MISSING if self.missing else Supply.PRESENT

    @property
    def detail(self) -> str:
        """``r760-mtl-az1: 3 nodes; 2 healthy available servers here``, or the missing InfraEnv."""
        nodes = f"{self.infra_env}: {self.needed} node{'' if self.needed == 1 else 's'}"
        if self.missing is None:
            return f"{nodes}; the MCE's InfraEnvs could not be read"
        if self.missing:
            return f"{nodes}; this MCE has no InfraEnv {' or '.join(self.missing)}"
        return f"{nodes}; {self._spares}"

    @property
    def _spares(self) -> str:
        if self.free_agents is None:
            return "its available servers unknown: the MCE's Agents could not be read"
        if not self.health_checked:
            text = (
                f"{self.free_agents} {_spares(self.free_agents)} here, their health not checked "
                "(server-scan is not configured)"
            )
        elif self.healthy is None:
            text = (
                f"{self.free_agents} {_spares(self.free_agents)} here, their health unknown "
                "without server-scan"
            )
        else:
            text = f"{self.healthy} healthy {_spares(self.healthy)} here"
            if self.not_in_server_scan:
                text += f" ({self.not_in_server_scan} more free, not in server-scan)"
        if self.used:
            text += f"; {self.used} used, left out (herzi removes {_them(self.used)})"
        return text


def summed_needs(nodepools: Iterable[tuple[str, int]]) -> tuple[tuple[str, int], ...]:
    """Replicas per server pool, summed over the nodepools that use it, sorted by pool."""
    needs: dict[str, int] = {}
    for node, replicas in nodepools:
        if replicas > 0:
            key = server_pool(infra_envs_in(node))
            needs[key] = needs.get(key, 0) + replicas
    return tuple(sorted(needs.items()))


def pool_supply(
    needs: Sequence[tuple[str, int]],
    agents: Sequence[AgentObservation] | None,
    rows: Sequence[ServerRow] | None,
    *,
    infra_envs: Collection[str] | None,
    server_scan: bool = True,
    used_labels: Sequence[str] = (),
) -> tuple[PoolSupply, ...]:
    """For each need, whether the MCE has its InfraEnvs, and their spares (ADR-0050's amendment).

    ``infra_envs`` are the MCE's InfraEnvs, ``None`` when they could not be
    read; ``agents`` is ``None`` when the MCE's Agents could not be read,
    ``rows`` when server-scan could not be. ``server_scan`` is ``False`` when
    this deployment has none: the spares are then counted without their health.
    A free Agent carrying one of ``used_labels`` is no spare, counted as
    ``used``. The spares are information: a new cluster's nodes are servers
    herzi installs, and the MCE keeps its free Agents for repairs.
    """
    finder = ServerFinder(rows) if rows is not None else None
    count = _Count(agents, finder, server_scan, used_labels)
    have = None if infra_envs is None else frozenset(infra_envs)
    return tuple(count.supply(node, needed, have) for node, needed in needs)


class _Count:
    """The MCE's free Agents per InfraEnv and their health: a server pool sums its own."""

    def __init__(
        self,
        agents: Sequence[AgentObservation] | None,
        finder: ServerFinder | None,
        server_scan: bool,
        used_labels: Sequence[str],
    ) -> None:
        self._known = agents is not None
        self._checked = server_scan
        finder = finder if server_scan else None
        self._health_known = finder is not None
        self._free: dict[str, int] = {}
        self._healthy: dict[str, int] = {}
        self._missing: dict[str, int] = {}
        self._used: dict[str, int] = {}
        for agent in agents or ():
            if agent.infra_env is None or why_not_free(agent) is not None:
                continue
            if used_label(agent, used_labels) is not None:
                _add(self._used, agent.infra_env)
                continue
            _add(self._free, agent.infra_env)
            row = finder.find(agent) if finder is not None else None
            if finder is not None and row is None:
                _add(self._missing, agent.infra_env)
            elif row is not None and usable(row):
                _add(self._healthy, agent.infra_env)

    def supply(self, node: str, needed: int, have: frozenset[str] | None) -> PoolSupply:
        """One server pool: the InfraEnvs the MCE lacks, and the spares of those it has."""
        envs = infra_envs_in(node)
        missing = None if have is None else tuple(env for env in envs if env not in have)
        if not self._known:
            return PoolSupply(node, needed, None, None, missing=missing)
        free = sum(self._free.get(env, 0) for env in envs)
        used = sum(self._used.get(env, 0) for env in envs)
        if not self._checked:
            return PoolSupply(
                node, needed, free, None, health_checked=False, used=used, missing=missing
            )
        if not self._health_known:
            return PoolSupply(node, needed, free, None, used=used, missing=missing)
        healthy = sum(self._healthy.get(env, 0) for env in envs)
        lost = sum(self._missing.get(env, 0) for env in envs)
        return PoolSupply(
            node, needed, free, healthy, not_in_server_scan=lost, used=used, missing=missing
        )


def _add(counts: dict[str, int], key: str) -> None:
    counts[key] = counts.get(key, 0) + 1


def _them(count: int) -> str:
    return "it" if count == 1 else "them"


def _spares(count: int) -> str:
    """The free Agents' words since 2026-12-05 (the user: "call it Available Servers")."""
    return "available server" if count == 1 else "available servers"
