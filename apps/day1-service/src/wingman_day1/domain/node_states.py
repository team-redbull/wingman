"""A node's state, what is happening to it now, and why it waits (ADR-0038).

The rules of ``docs/notes/2026-11-11-cluster-nodes-api.md`` §1 for one
Machine, one function each; :mod:`wingman_day1.domain.node_pools` joins the
hub's objects and applies them.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Final

from wingman_day1.domain.free_agents import FreeAgents
from wingman_day1.domain.machines import (
    DELETION_STEPS_V1BETA1,
    DELETION_STEPS_V1BETA2,
    AgentMachineObservation,
    AgentObservation,
    MachineObservation,
    condition,
    is_true,
    sentence,
)
from wingman_day1.domain.node_pool_updates import IN_PLACE, REPLACE, PoolUpdate
from wingman_day1.domain.status import NodePoolObservation

INSTALLED_AGENT_STATES: Final = frozenset({"installed", "added-to-existing-cluster"})


class NodeState(StrEnum):
    """A node's state; the order here is the order nodes are listed in."""

    FAILED = "failed"
    DELETING = "deleting"
    WAITING = "waiting"
    MISSING = "missing"
    INSTALLING = "installing"
    JOINING = "joining"
    NOT_READY = "not_ready"
    READY = "ready"


_REPLACE_CURRENT: Final = frozenset(
    {NodeState.DELETING, NodeState.INSTALLING, NodeState.JOINING, NodeState.WAITING}
)


# ── The rules, one function each ─────────────────────────────────────────────


def node_state(
    machine: MachineObservation,
    agent_machine: AgentMachineObservation | None,
    agent: AgentObservation | None,
    *,
    degraded: bool = False,
) -> NodeState:
    """The state, by the first rule that holds (contract §1)."""
    if machine.deleting:
        return NodeState.DELETING
    if machine.phase == "Failed" or degraded:
        return NodeState.FAILED
    if not _reserved(machine, agent_machine):
        return NodeState.WAITING
    if machine.node_name:
        return (
            NodeState.READY if is_true(machine.conditions, "NodeHealthy") else NodeState.NOT_READY
        )
    if not _installed(agent_machine, agent):
        return NodeState.INSTALLING
    return NodeState.JOINING


def _reserved(machine: MachineObservation, agent_machine: AgentMachineObservation | None) -> bool:
    """An Agent is reserved for it (``AgentReserved`` True), or it plainly has one."""
    if machine.node_name or machine.agent_name:
        return True
    if agent_machine is None:
        return False
    return (
        is_true(agent_machine.conditions, "AgentReserved") or agent_machine.agent_name is not None
    )


def _installed(
    agent_machine: AgentMachineObservation | None, agent: AgentObservation | None
) -> bool:
    if agent is not None and (
        agent.state in INSTALLED_AGENT_STATES or is_true(agent.conditions, "Installed")
    ):
        return True
    return agent_machine is not None and is_true(agent_machine.conditions, "Installed")


def is_current(
    state: NodeState, upgrade_type: str | None, update: PoolUpdate | None, *, degraded: bool
) -> bool:
    """Whether the pool's update is working on this node now (contract §1, ``current``)."""
    if upgrade_type == IN_PLACE:
        return degraded or (update is not None and state is NodeState.NOT_READY)
    if upgrade_type == REPLACE:
        return update is not None and state in _REPLACE_CURRENT
    return False


def activity(
    state: NodeState,
    machine: MachineObservation,
    agent: AgentObservation | None,
    *,
    updating_in_place: bool,
    degraded_reason: str | None,
) -> str | None:
    """What is happening to the node now, in words; ``None`` when nothing is."""
    match state:
        case NodeState.DELETING:
            return deletion_step(machine)
        case NodeState.FAILED:
            if degraded_reason is not None:
                return degraded_reason
            failure = machine.failure_message or machine.failure_reason
            return f"Failed: {failure}" if failure else None
        case NodeState.INSTALLING:
            if agent is not None and agent.stage:
                return f"Installing: {agent.stage}"
            if agent is not None and agent.state:
                return f"Installing ({agent.state})"
            return "Installing"
        case NodeState.JOINING:
            return "Joining the cluster"
        case NodeState.NOT_READY:
            why = _node_health(machine)
            return (
                f"Rebooting for the update ({why})"
                if updating_in_place
                else f"Node not ready: {why}"
            )
        case _:
            return None


def _node_health(machine: MachineObservation) -> str:
    health = condition(machine.conditions, "NodeHealthy")
    if health is None:
        return "NodeHealthy is not reported"
    return sentence(health.message) or health.reason or f"NodeHealthy is {health.status}"


def deletion_step(machine: MachineObservation) -> str:
    """The deletion step a deleting Machine is on: v1beta2 ``Deleting``, else the first unmet."""
    deleting = condition(machine.v1beta2_conditions, "Deleting")
    if deleting is not None and deleting.status == "True" and deleting.reason:
        return DELETION_STEPS_V1BETA2.get(deleting.reason, deleting.reason)
    for kind, words in DELETION_STEPS_V1BETA1:
        found = condition(machine.conditions, kind)
        if found is not None and found.status == "False":
            if found.reason == "DrainingFailed":
                return f"Draining failed: {sentence(found.message)}".rstrip(": ")
            return words
    return "Deleting"


def waiting_for(
    agent_machine: AgentMachineObservation | None,
    free: FreeAgents | None,
    pool: NodePoolObservation,
) -> str:
    """Why no Agent is reserved for a Machine, from its AgentMachine and the pool's Agents."""
    if agent_machine is None:
        return "Its AgentMachine does not exist yet"
    reserved = condition(agent_machine.conditions, "AgentReserved")
    if reserved is not None and reserved.reason == "AgentNotYetFound" and reserved.message:
        return f"No Agent reserved yet: {sentence(reserved.message)}"
    if free is None:
        reason = f" ({reserved.reason})" if reserved is not None and reserved.reason else ""
        return f"No Agent is reserved for it{reason}; the Agents could not be counted"
    selector = pool.agent_selector.describe() if pool.agent_selector else None
    if free.matching == 0:
        return (
            f"No Agent matches this NodePool's selector ({selector})"
            if selector
            else "There is no Agent in the cluster's agent namespace"
        )
    if free.free == 0:
        why = ", ".join(f"{count} {reason}" for reason, count in free.not_free)
        return (
            f"No free Agent matches this NodePool: {_agents_match(free.matching)} its selector, "
            f"none is free ({why})"
        )
    if free.free == 1:
        return "Waiting for the Agent provider to reserve the 1 free Agent"
    return f"Waiting for the Agent provider to reserve one of the {free.free} free Agents"


def _agents_match(count: int) -> str:
    return f"{count} Agent matches" if count == 1 else f"{count} Agents match"
