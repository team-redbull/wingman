"""server-scan's servers of each node type at a site, per zone once it says (ADR-0072, 2026-12-03).

A new cluster's nodes are servers herzi installs from server-scan into the
MCE's pools: the MCE's free Agents are spares, kept for repairs (the user,
2026-12-03). So "can this cluster be filled?" is server-scan's question, and
it is asked by node type and site: every server is named
``ocp-<flavor>-<size>-<site>-<serial>`` (``node_types.parse_server``), so its
name says the node type it serves and the site it is at. A name off the
convention serves no node type here.

- **Available** is a server in no MCE (``openshift_state`` ``AVAILABLE``)
  that the add-server workflow would not refuse for safety: not locked, not in
  maintenance, not contested (``inventory.why_not``). It is **ready** when a
  pool draw could pick it (``HEALTHY`` and reachable), else it **needs a fix**
  (``inventory.health_problems``): Inventory Management's own split, so the
  two pages never disagree.
- **The zone.** The zone is in no server's name, and server-scan records none
  yet. A row that carries one (``ServerRow.zone``) is counted in that zone;
  one without is counted as **any zone**: it may be cabled in whichever zone
  the cluster needs. Until server-scan records zones every server is any
  zone, and the counts are the site's; they become each zone's without
  another change to Wingman.
- **Total** is every server of the node type at the site, whatever its
  state: where the node type exists.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field

from wingman_day1.domain.inventory import AVAILABLE_STATE, health_problems, why_not
from wingman_day1.domain.node_types import natural, parse_server
from wingman_day1.domain.servers import ServerRow


@dataclass(frozen=True, slots=True)
class ServerCount:
    """Available servers: those a pool draw could pick now, and those that need a fix first."""

    ready: int = 0
    needs_fix: int = 0

    def plus(self, row: ServerRow) -> ServerCount:
        """This count with one more available server, by its health."""
        if health_problems(row):
            return ServerCount(self.ready, self.needs_fix + 1)
        return ServerCount(self.ready + 1, self.needs_fix)


@dataclass(frozen=True, slots=True)
class ZoneServers:
    """The available servers server-scan places in one zone."""

    zone: str
    count: ServerCount


@dataclass(frozen=True, slots=True)
class NodeTypeServers:
    """One node type at one site, as server-scan's servers give it."""

    node_type: str
    site: str
    total: int
    """Every server of it at the site, whatever its state."""
    zones: tuple[ZoneServers, ...] = ()
    """The available ones server-scan places in a zone, in zone order."""
    any_zone: ServerCount = field(default_factory=ServerCount)
    """The available ones server-scan places in no zone: any zone may take them."""

    @property
    def available(self) -> ServerCount:
        """Every available one, zoned or not."""
        counts = [z.count for z in self.zones] + [self.any_zone]
        return ServerCount(sum(c.ready for c in counts), sum(c.needs_fix for c in counts))


def available(row: ServerRow) -> bool:
    """In no MCE, and nothing the workflow refuses for safety stands in the way."""
    return row.state == AVAILABLE_STATE and why_not(row) is None


@dataclass(slots=True)
class _Tally:
    total: int = 0
    any_zone: ServerCount = field(default_factory=ServerCount)
    zones: dict[str, ServerCount] = field(default_factory=dict)

    def add(self, row: ServerRow) -> None:
        self.total += 1
        if not available(row):
            return
        if row.zone:
            self.zones[row.zone] = self.zones.get(row.zone, ServerCount()).plus(row)
        else:
            self.any_zone = self.any_zone.plus(row)


def supply(rows: Iterable[ServerRow], *, site: str | None = None) -> tuple[NodeTypeServers, ...]:
    """The node types server-scan's servers serve, by node type and site; ``site`` keeps one."""
    found: dict[tuple[str, str], _Tally] = {}
    for row in rows:
        name = parse_server(row.name)
        if name is None or (site is not None and name.site != site):
            continue
        found.setdefault((name.node_type, name.site), _Tally()).add(row)
    return tuple(
        NodeTypeServers(
            node_type,
            at,
            tally.total,
            tuple(ZoneServers(z, tally.zones[z]) for z in sorted(tally.zones, key=natural)),
            tally.any_zone,
        )
        for (node_type, at), tally in sorted(found.items())
    )


def zones_known(rows: Iterable[ServerRow]) -> bool:
    """Whether server-scan records a zone on any server: until then every count is a site's."""
    return any(row.zone for row in rows)
