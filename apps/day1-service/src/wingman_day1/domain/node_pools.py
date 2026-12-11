"""A hosted cluster's nodes by NodePool: what is there, what is missing and why (ADR-0038).

The MCE hub's objects are joined here, pure:

    NodePool  <- Machine (annotation hypershift.openshift.io/nodePool = <ns>/<pool>)
    Machine   -> AgentMachine (spec.infrastructureRef) -> Agent (status.agentRef)
    Agent     -> BareMetalHost (label agent-install.openshift.io/bmh) = server-scan's server

and each Machine gets a state, what is happening to it now, whether the
pool's update is working on it, and, when it waits, why. The rules are
``docs/notes/2026-11-11-cluster-nodes-api.md`` §1, one function each: a
node's in :mod:`~wingman_day1.domain.node_states`, a pool's update and
problems in :mod:`~wingman_day1.domain.node_pool_updates`, its free Agents in
:mod:`~wingman_day1.domain.free_agents`, and an Agent's server in
:mod:`~wingman_day1.domain.agent_servers`. What each object says and where
upstream sets it is ``docs/ecosystem/notes/hypershift-node-state.md``.

Only the MCE is read, never a hosted cluster's own API. So an InPlace
update's drain before a reboot, and which node it takes next, are not
visible: the hub shows a node only once its reboot makes it not ready.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from wingman_day1.domain.agent_servers import ServerFinder
from wingman_day1.domain.free_agents import FreeAgents, free_agents
from wingman_day1.domain.machines import (
    AgentMachineObservation,
    AgentObservation,
    MachineObservation,
    MachineSetObservation,
    machine_server,
)
from wingman_day1.domain.names import HostedClusterRef
from wingman_day1.domain.node_pool_updates import (
    IN_PLACE,
    REPLACE,
    PoolUpdate,
    degraded_node,
    newest_machine_set,
    pool_problems,
    pool_update,
)
from wingman_day1.domain.node_states import (
    NodeState,
    activity,
    is_current,
    node_state,
    waiting_for,
)
from wingman_day1.domain.servers import ServerRow, node_cluster_names
from wingman_day1.domain.status import Autoscaling, HostedClusterObservation, NodePoolObservation

_STATE_ORDER: Final = {state: index for index, state in enumerate(NodeState)}


@dataclass(frozen=True, slots=True)
class ClusterMachines:
    """Everything the hub holds about one cluster's workers."""

    hosted_cluster: HostedClusterObservation
    node_pools: Sequence[NodePoolObservation]
    machines: Sequence[MachineObservation] = ()
    machine_sets: Sequence[MachineSetObservation] = ()
    agent_machines: Sequence[AgentMachineObservation] = ()
    agents: Sequence[AgentObservation] | None = None
    """``None`` when they could not be read (no agent namespace): free Agents are unknown."""


@dataclass(frozen=True, slots=True)
class AgentSummary:
    """The Agent reserved for a Machine."""

    name: str
    state: str | None
    stage: str | None


@dataclass(frozen=True, slots=True)
class NodeView:
    """One node of a pool: a Machine, or one the pool wants and has not got."""

    state: NodeState
    machine: str | None = None
    node_name: str | None = None
    current: bool = False
    activity: str | None = None
    waiting_for: str | None = None
    outdated: bool | None = None
    agent: AgentSummary | None = None
    server_name: str | None = None
    """server-scan's name when it knows the server, else the BareMetalHost's."""
    server: ServerRow | None = None
    machine_server: str | None = None
    """The server update-nodepool takes this Machine to be (``machines.machine_server``)."""


@dataclass(frozen=True, slots=True)
class NodePoolView:
    """A NodePool, its update and problems, and its nodes."""

    name: str
    wanted: int | None
    """``spec.replicas`` (0 when unset); ``None`` only when the pool autoscales."""
    autoscaling: Autoscaling | None
    ready: int
    """``status.replicas``, 0 when unset."""
    version: str | None
    upgrade_type: str | None
    agent_selector: str | None
    update: PoolUpdate | None
    problems: tuple[str, ...]
    free_agents: FreeAgents | None
    nodes: tuple[NodeView, ...]


@dataclass(frozen=True, slots=True)
class NodesByPool:
    """A cluster's NodePools with their nodes, and the servers no Machine leads to."""

    node_pools: tuple[NodePoolView, ...]
    unassigned: tuple[ServerRow, ...]

    def servers(self) -> list[ServerRow]:
        """Every server shown: the nodes' and the unassigned ones."""
        nodes = [n.server for p in self.node_pools for n in p.nodes if n.server is not None]
        return [*nodes, *self.unassigned]

    def leads_to(self, server_id: str, server_name: str) -> bool:
        """Whether a Machine of the cluster leads to this server (by id, or by name)."""
        name = server_name.lower()
        return any(
            (node.server is not None and node.server.id == server_id)
            or (node.server_name is not None and node.server_name.lower() == name)
            for pool in self.node_pools
            for node in pool.nodes
        )


# ── The join ─────────────────────────────────────────────────────────────────


def nodes_by_pool(
    hosted: HostedClusterRef,
    observed: ClusterMachines,
    servers: Sequence[ServerRow] | None,
) -> NodesByPool:
    """Each NodePool with its nodes, and the servers no Machine leads to.

    ``unassigned`` holds the servers server-scan places in the cluster that no
    Machine leads to; it is empty when server-scan is not read.
    """
    finder = ServerFinder(servers or ())
    agent_machines = {am.name: am for am in observed.agent_machines}
    agents = {agent.name: agent for agent in observed.agents or ()}
    pools = tuple(
        _pool_view(
            pool,
            [m for m in observed.machines if m.node_pool == f"{hosted.namespace}/{pool.name}"],
            [s for s in observed.machine_sets if _set_of(s, pool.name, hosted.namespace)],
            agent_machines=agent_machines,
            agents=agents,
            all_agents=observed.agents,
            finder=finder,
        )
        for pool in sorted(observed.node_pools, key=lambda pool: pool.name)
    )
    reached = {node.server.id for pool in pools for node in pool.nodes if node.server}
    names = node_cluster_names(hosted)
    unassigned = tuple(
        sorted(
            (r for r in servers or () if r.cluster_name in names and r.id not in reached),
            key=lambda row: (row.name, row.id),
        )
    )
    return NodesByPool(node_pools=pools, unassigned=unassigned)


def _set_of(machine_set: MachineSetObservation, pool: str, namespace: str) -> bool:
    """Whether a MachineSet is the pool's: by annotation, else by name (InPlace) or label."""
    if machine_set.node_pool is not None:
        return machine_set.node_pool == f"{namespace}/{pool}"
    return pool in (machine_set.name, machine_set.deployment)


def _pool_view(
    pool: NodePoolObservation,
    machines: Sequence[MachineObservation],
    machine_sets: Sequence[MachineSetObservation],
    *,
    agent_machines: Mapping[str, AgentMachineObservation],
    agents: Mapping[str, AgentObservation],
    all_agents: Sequence[AgentObservation] | None,
    finder: ServerFinder,
) -> NodePoolView:
    update = pool_update(pool.conditions, machine_sets)
    degraded = degraded_node(pool.conditions, machine_sets)
    free = free_agents(pool, all_agents)
    newest = newest_machine_set(machine_sets) if pool.upgrade_type == REPLACE else None
    wanted = (pool.replicas or 0) if pool.autoscaling is None else None
    nodes = [
        _node_view(
            machine,
            pool,
            agent_machine=agent_machines.get(machine.infrastructure_ref or machine.name),
            agents=agents,
            update=update,
            degraded=degraded,
            free=free,
            newest=newest,
            finder=finder,
        )
        for machine in machines
    ]
    nodes += missing_nodes(wanted, machines)
    return NodePoolView(
        name=pool.name,
        wanted=wanted,
        autoscaling=pool.autoscaling,
        ready=pool.current_replicas,
        version=pool.version,
        upgrade_type=pool.upgrade_type,
        agent_selector=pool.agent_selector.describe() if pool.agent_selector else None,
        update=update,
        problems=pool_problems(pool.conditions),
        free_agents=free,
        nodes=tuple(sorted(nodes, key=_node_order)),
    )


def _node_view(
    machine: MachineObservation,
    pool: NodePoolObservation,
    *,
    agent_machine: AgentMachineObservation | None,
    agents: Mapping[str, AgentObservation],
    update: PoolUpdate | None,
    degraded: tuple[str, str] | None,
    free: FreeAgents | None,
    newest: str | None,
    finder: ServerFinder,
) -> NodeView:
    agent_name = (agent_machine.agent_name if agent_machine else None) or machine.agent_name
    agent = agents.get(agent_name) if agent_name else None
    is_degraded = degraded is not None and machine.node_name == degraded[0]
    state = node_state(machine, agent_machine, agent, degraded=is_degraded)
    in_place = pool.upgrade_type == IN_PLACE
    server = finder.find(agent) if agent else None
    return NodeView(
        state=state,
        machine=machine.name,
        node_name=machine.node_name,
        current=is_current(state, pool.upgrade_type, update, degraded=is_degraded),
        activity=activity(
            state,
            machine,
            agent,
            updating_in_place=in_place and update is not None,
            degraded_reason=degraded[1] if degraded and is_degraded else None,
        ),
        waiting_for=(
            waiting_for(agent_machine, free, pool) if state is NodeState.WAITING else None
        ),
        outdated=(machine.machine_set != newest) if newest is not None else None,
        agent=AgentSummary(agent.name, agent.state, agent.stage) if agent else None,
        server_name=server.name if server else (agent.bmh if agent else None),
        server=server,
        machine_server=machine_server(agent, machine.node_name),
    )


def missing_nodes(wanted: int | None, machines: Sequence[MachineObservation]) -> list[NodeView]:
    """One ``missing`` row per Machine the pool wants beyond its non-deleting ones."""
    have = sum(1 for machine in machines if not machine.deleting)
    if wanted is None or wanted <= have:
        return []
    missing = wanted - have
    rest = "one is still to be created" if missing == 1 else f"{missing} are still to be created"
    nodes = "node" if wanted == 1 else "nodes"
    machines_word = "Machine" if have == 1 else "Machines"
    why = f"The NodePool wants {wanted} {nodes} and has {have} {machines_word}; {rest}"
    return [NodeView(state=NodeState.MISSING, waiting_for=why) for _ in range(missing)]


def _node_order(node: NodeView) -> tuple[int, str]:
    return _STATE_ORDER[node.state], node.server_name or node.machine or ""
