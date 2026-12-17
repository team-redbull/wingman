"""An InfraEnv off the naming convention, split by its Agents' zone labels (ADR-0073).

An InfraEnv named per hardware type (``hp-gen11-site1-64c``) names no zone:
3.73.0 gave its node type one NodePool. With ``DAY1_ZONE_LABEL_SPLIT`` on and
the MCE's hub read, its zones are the ``topology.kubernetes.io/zone`` values
its Agents carry, and its own agentLabels' zone when it sets one (the Agents
it discovers carry it): one NodePool per zone, each selecting its zone's
Agents (``zone_selectors``). Each zone says how many of the InfraEnv's Agents
carry it, free and bound, since a NodePool on a zone no Agent carries waits
forever.

- A zone value that cannot end a NodePool's name (``zone_selectors.usable_zone``)
  names no zone: its Agents count as unzoned.
- An InfraEnv none of whose Agents carries a usable zone stays one NodePool
  on the whole InfraEnv, as with the setting off, and says how many Agents it
  has without one (:attr:`NodeType.unzoned_agents`).
- A convention InfraEnv is never split: its name names its zone. Without the
  hub nothing is split: no repo knows which Agent carries which zone.

Every zone also says its **spares** (:func:`with_spares`, ADR-0072's
2026-12-03 amendment): its free Agents on the MCE, kept for repairs. A
convention zone's are its InfraEnv's; a split zone's, the free Agents that
carry it. A free Agent carrying a used-Agent label (``used_agents``: herzi's
``redbull.io/claimed``, or the deployment's excluded labels) is none of
them, nor free in a split zone's count: herzi retires it and never counts it
as supply, and no NodePool that excludes the label takes it, as placement
counts it (``mce_capacity``).
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace

from wingman_day1.domain.free_agents import why_not_free
from wingman_day1.domain.machines import AgentObservation
from wingman_day1.domain.node_types import (
    ZONE_LABEL,
    AgentCount,
    NodeType,
    Zone,
    natural,
    parse,
)
from wingman_day1.domain.used_agents import used_label
from wingman_day1.domain.zone_selectors import usable_zone


def splittable(node_type: NodeType) -> str | None:
    """The one InfraEnv off the convention a node type is, if it is one; else ``None``."""
    if len(node_type.zones) != 1:
        return None
    infra_env = node_type.zones[0].infra_env
    return infra_env if infra_env == node_type.name and parse(infra_env) is None else None


def to_split(node_types: Iterable[NodeType]) -> list[str]:
    """The InfraEnvs whose Agents the split reads: every node type off the convention."""
    return sorted({name for t in node_types if (name := splittable(t)) is not None})


@dataclass(slots=True)
class _Tally:
    unzoned: int = 0
    zones: dict[str, AgentCount] = field(default_factory=dict)

    def add(self, zone: str, reason: str | None) -> None:
        count = self.zones.get(zone, AgentCount(0, 0, 0))
        self.zones[zone] = AgentCount(
            count.total + 1, count.free + (reason is None), count.bound + (reason == "bound")
        )


def _why_not_taken(agent: AgentObservation, used_labels: Sequence[str]) -> str | None:
    """Why no NodePool takes the Agent now: :func:`why_not_free`'s reason, else ``used``."""
    reason = why_not_free(agent)
    if reason is None and used_label(agent, used_labels) is not None:
        return "used"
    return reason


def _tallies(
    agents: Iterable[AgentObservation], used_labels: Sequence[str]
) -> dict[str, tuple[dict[str, AgentCount], int]]:
    """Per InfraEnv: its Agents by usable zone, and how many carry none."""
    found: dict[str, _Tally] = {}
    for agent in agents:
        if agent.infra_env is None:
            continue
        tally = found.setdefault(agent.infra_env, _Tally())
        zone = agent.labels.get(ZONE_LABEL)
        if usable_zone(zone):
            tally.add(str(zone), _why_not_taken(agent, used_labels))
        else:
            tally.unzoned += 1
    return {name: (t.zones, t.unzoned) for name, t in found.items()}


def split(
    node_types: Sequence[NodeType],
    agents: Iterable[AgentObservation],
    *,
    used_labels: Sequence[str],
) -> tuple[NodeType, ...]:
    """``node_types`` with each one off the convention split by its Agents' zones.

    ``agents`` are those of :func:`to_split`'s InfraEnvs. A zone the InfraEnv's
    agentLabels set counts with none of its Agents when none carries it. A
    free Agent carrying one of ``used_labels`` counts in its zone's total, not
    as free.
    """
    tallies = _tallies(agents, used_labels)
    out: list[NodeType] = []
    for node_type in node_types:
        infra_env = splittable(node_type)
        if infra_env is None:
            out.append(node_type)
            continue
        zones, unzoned = tallies.get(infra_env, ({}, 0))
        own = node_type.zones[0].zone
        if usable_zone(own):
            zones = {str(own): AgentCount(0, 0, 0), **zones}
        if not zones:
            out.append(replace(node_type, unzoned_agents=unzoned))
            continue
        out.append(
            NodeType(
                node_type.name,
                tuple(Zone(z, infra_env, agents=zones[z]) for z in sorted(zones, key=natural)),
                zone_label=True,
                unzoned_agents=unzoned,
            )
        )
    return tuple(out)


def with_spares(
    node_types: Sequence[NodeType],
    agents: Iterable[AgentObservation],
    *,
    used_labels: Sequence[str],
) -> tuple[NodeType, ...]:
    """``node_types`` with each zone's spares: the free Agents of its InfraEnv, or of its zone.

    ``agents`` are those of every InfraEnv the node types name. A split zone's
    are its count's free ones; an InfraEnv's with no Agent listed has none. A
    free Agent carrying one of ``used_labels`` is no spare.
    """
    free: dict[str, int] = {}
    for agent in agents:
        if agent.infra_env is not None and _why_not_taken(agent, used_labels) is None:
            free[agent.infra_env] = free.get(agent.infra_env, 0) + 1

    def spares(zone: Zone) -> int:
        return zone.agents.free if zone.agents is not None else free.get(zone.infra_env, 0)

    return tuple(
        replace(t, zones=tuple(replace(z, spares=spares(z)) for z in t.zones)) for t in node_types
    )
