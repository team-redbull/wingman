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
- **The zone.** The zone is in no server's name; server-scan records it once
  an admin sets it (``ServerRow.zone``, since server-scan 7.10.0). A row that
  carries one is counted in that zone. One without is counted apart, as
  **no zone**: add-server-to-mce's pool draw into an InfraEnv with a zone
  label takes only the servers server-scan has in that zone (workflows
  ``e698f81``), so no zoned InfraEnv draws it until its zone is set; only an
  InfraEnv without the label does (ADR-0072's 2026-12-17 amendment).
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
    no_zone: ServerCount = field(default_factory=ServerCount)
    """The available ones server-scan has no zone for: no zoned InfraEnv's pool draw takes them."""

    @property
    def available(self) -> ServerCount:
        """Every available one, zoned or not."""
        counts = [z.count for z in self.zones] + [self.no_zone]
        return ServerCount(sum(c.ready for c in counts), sum(c.needs_fix for c in counts))


def available(row: ServerRow) -> bool:
    """In no MCE, and nothing the workflow refuses for safety stands in the way."""
    return row.state == AVAILABLE_STATE and why_not(row) is None


@dataclass(slots=True)
class _Tally:
    total: int = 0
    no_zone: ServerCount = field(default_factory=ServerCount)
    zones: dict[str, ServerCount] = field(default_factory=dict)

    def add(self, row: ServerRow) -> None:
        self.total += 1
        if not available(row):
            return
        if row.zone:
            self.zones[row.zone] = self.zones.get(row.zone, ServerCount()).plus(row)
        else:
            self.no_zone = self.no_zone.plus(row)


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
            tally.no_zone,
        )
        for (node_type, at), tally in sorted(found.items())
    )
