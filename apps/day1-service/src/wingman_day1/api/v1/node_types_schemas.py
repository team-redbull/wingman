"""The bodies of the node-type reads (ADR-0072): an MCE's node types and zones, the fleet's.

``GET /mces/{mce}/node-types`` keeps its shape since 3.69.0, a list, and
gains fields: each node type's ``source`` and each zone's ``confirmed``; since
3.74.0 each node type's ``zone_label`` and ``unzoned_agents`` and each zone's
``agents`` (ADR-0073). What is the MCE's as a whole (why its hub was not read,
its site's zones, whether the zone-label split is on) is ``GET /mces/{mce}/zones``.
"""

from __future__ import annotations

from pydantic import BaseModel

from wingman_day1.application.node_types import (
    FleetNodeType,
    MceNodeTypes,
    Source,
    Unread,
)
from wingman_day1.domain.node_types import AgentCount, NodeType, Zone


class AgentCountOut(BaseModel):
    """The InfraEnv's Agents carrying a zone's label (ADR-0073): all, free, bound to a cluster."""

    total: int
    free: int
    bound: int

    @classmethod
    def of(cls, count: AgentCount | None) -> AgentCountOut | None:
        """From the domain's count; ``None`` when not counted."""
        return None if count is None else cls(total=count.total, free=count.free, bound=count.bound)


class ZoneOut(BaseModel):
    """One zone of a node type: the InfraEnv that serves it."""

    zone: str | None
    """Its ``topology.kubernetes.io/zone`` label, else its name's zone; ``None``: unnamed."""
    infra_env: str
    confirmed: bool
    """Seen on the MCE's hub; ``false``: inferred from the day1 repo (``<node type>-<zone>``)."""
    agents: AgentCountOut | None = None
    """Of a ``zone_label`` node type: the InfraEnv's Agents that carry this zone."""

    @classmethod
    def of(cls, zone: Zone) -> ZoneOut:
        """From the domain's zone."""
        return cls(
            zone=zone.zone,
            infra_env=zone.infra_env,
            confirmed=zone.confirmed,
            agents=AgentCountOut.of(zone.agents),
        )


class NodeTypeOut(BaseModel):
    """A node type on an MCE, ``r760-mtl``: InfraEnvs that differ only by zone (ADR-0072)."""

    name: str
    zones: list[ZoneOut]
    source: Source
    """``hub``: the MCE's InfraEnvs, read live; ``day1``: inferred from the day1 repo."""
    zone_label: bool = False
    """Its zones are its one InfraEnv's Agents' ``topology.kubernetes.io/zone`` values (ADR-0073):
    each zone's NodePool draws from that InfraEnv and selects the zone's Agents."""
    unzoned_agents: int | None = None
    """With the split on, of an InfraEnv off the convention: its Agents with no usable zone."""

    @classmethod
    def of(cls, node_type: NodeType, source: Source) -> NodeTypeOut:
        """From the domain's node type and where it was read."""
        return cls(
            name=node_type.name,
            zones=[ZoneOut.of(z) for z in node_type.zones],
            source=source,
            zone_label=node_type.zone_label,
            unzoned_agents=node_type.unzoned_agents,
        )

    @classmethod
    def every(cls, found: MceNodeTypes) -> list[NodeTypeOut]:
        """An MCE's node types, each with where they were read."""
        return [cls.of(t, found.source) for t in found.node_types]


class MceZoneOut(BaseModel):
    """A zone of an MCE's site: whether its hub serves it, and what shows it."""

    zone: str
    confirmed: bool
    seen_in: list[str]
    """``InfraEnv <name>``, ``seed <name>``, ``KV cluster <name>``, or ``DAY1_DEFAULT_ZONES``."""


class MceZonesOut(BaseModel):
    """``GET /mces/{mce}/zones``: the zones a node type is spread over on this MCE, and why."""

    mce: str
    site: str | None
    source: Source
    unread: Unread | None
    """Why the hub was not read: live status is off, or the read failed; ``null`` from the hub."""
    detail: str | None
    zones: list[MceZoneOut]
    zone_label_split: bool = False
    """``DAY1_ZONE_LABEL_SPLIT`` (ADR-0073): with the hub read, an InfraEnv off the naming
    convention is split by its Agents' zone labels; without it, such an InfraEnv is one NodePool."""

    @classmethod
    def of(cls, found: MceNodeTypes) -> MceZonesOut:
        """From the use case's answer."""
        return cls(
            mce=found.mce,
            site=found.site,
            source=found.source,
            unread=found.unread,
            detail=found.detail,
            zones=[
                MceZoneOut(zone=z.zone, confirmed=z.confirmed, seen_in=list(z.seen_in))
                for z in found.zones
            ],
            zone_label_split=found.zone_label_split,
        )


class FleetNodeTypeOut(BaseModel):
    """``GET /node-types``: a node type some Customer MCE has, the flavor editor's suggestion."""

    name: str
    mces: list[str]
    confirmed: bool
    """Seen on an MCE's hub; ``false`` when only the day1 repo's cluster files name it."""

    @classmethod
    def of(cls, found: FleetNodeType) -> FleetNodeTypeOut:
        """From the use case's answer."""
        return cls(name=found.name, mces=list(found.mces), confirmed=found.confirmed)
