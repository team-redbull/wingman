"""The Agents a NodePool's selector matches, and which of them the Agent provider would take.

The nodes view counts them for a pool (ADR-0038); placement and Inventory
use the provider's rule, :func:`why_not_free`, too (ADR-0050).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass

from wingman_day1.domain.machines import AgentObservation, condition, is_true
from wingman_day1.domain.selectors import selects
from wingman_day1.domain.status import NodePoolObservation


@dataclass(frozen=True, slots=True)
class FreeAgents:
    """The Agents a NodePool's selector matches, and how many of them are free."""

    matching: int
    free: int
    not_free: tuple[tuple[str, int], ...] = ()
    """Why the others are not free, most common first: ``("bound", 3)``, ..."""


def free_agents(
    pool: NodePoolObservation, agents: Sequence[AgentObservation] | None
) -> FreeAgents | None:
    """The Agents the pool's selector matches, and how many the provider could take."""
    if agents is None:
        return None
    reasons = Counter(
        why_not_free(agent) for agent in agents if selects(pool.agent_selector, agent.labels)
    )
    matching = sum(reasons.values())
    free = reasons.pop(None, 0)
    not_free = tuple(
        (reason, count)
        for reason, count in sorted(reasons.items(), key=lambda item: (-item[1], str(item[0])))
        if reason is not None
    )
    return FreeAgents(matching=matching, free=free, not_free=not_free)


def why_not_free(agent: AgentObservation) -> str | None:
    """Why the Agent provider would not take this Agent; ``None`` when it would.

    Its rule (``isValidAgent``): no ``agentMachineRef`` label, approved,
    ``Validated`` and ``Connected`` True, ``Bound`` False.
    """
    bound = condition(agent.conditions, "Bound")
    if agent.taken_by is not None or bound is None or bound.status != "False":
        return "bound"
    if not agent.approved:
        return "not approved"
    if not is_true(agent.conditions, "Connected"):
        return "not connected"
    if not is_true(agent.conditions, "Validated"):
        return "not validated"
    return None
