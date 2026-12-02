"""The bodies of the node-type reads (ADR-0072): an MCE's node types and zones, the fleet's.

``GET /mces/{mce}/node-types`` keeps its shape since 3.69.0, a list, and
gains fields: each node type's ``source`` and each zone's ``confirmed``.
What is the MCE's as a whole (why its hub was not read, its site's zones) is
``GET /mces/{mce}/zones``.
"""

from __future__ import annotations

from pydantic import BaseModel

from wingman_day1.application.node_types import (
    FleetNodeType,
    MceNodeTypes,
    Source,
    Unread,
)
from wingman_day1.domain.node_types import NodeType


class ZoneOut(BaseModel):
    """One zone of a node type: the InfraEnv that serves it."""

    zone: str | None
    """Its ``topology.kubernetes.io/zone`` label, else its name's zone; ``None``: unnamed."""
    infra_env: str
    confirmed: bool
    """Seen on the MCE's hub; ``false``: inferred from the day1 repo (``<node type>-<zone>``)."""


class NodeTypeOut(BaseModel):
    """A node type on an MCE, ``r760-mtl``: InfraEnvs that differ only by zone (ADR-0072)."""

    name: str
    zones: list[ZoneOut]
    source: Source
    """``hub``: the MCE's InfraEnvs, read live; ``day1``: inferred from the day1 repo."""

    @classmethod
    def of(cls, node_type: NodeType, source: Source) -> NodeTypeOut:
        """From the domain's node type and where it was read."""
        return cls(
            name=node_type.name,
            zones=[
                ZoneOut(zone=z.zone, infra_env=z.infra_env, confirmed=z.confirmed)
                for z in node_type.zones
            ],
            source=source,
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
