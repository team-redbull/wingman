"""server-scan's server for an Agent (ADR-0038).

The nodes view joins a Machine's Agent to its server with it; placement and
Inventory join free Agents the same way (ADR-0050).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable

from wingman_day1.domain.machines import AgentObservation
from wingman_day1.domain.servers import ServerRow


class ServerFinder:
    """server-scan's server for an Agent: by its BareMetalHost name, then MAC, then serial.

    A BareMetalHost name is a Kubernetes name (lowercase), so names are
    compared ignoring case. server-scan names are not unique, so a name that
    several servers share is settled by MAC or serial, or not at all.
    """

    def __init__(self, rows: Iterable[ServerRow]) -> None:
        """Index ``rows``, normally the whole fleet."""
        self._by_name: dict[str, list[ServerRow]] = defaultdict(list)
        self._by_mac: dict[str, list[ServerRow]] = defaultdict(list)
        self._by_serial: dict[str, list[ServerRow]] = defaultdict(list)
        for row in rows:
            self._by_name[row.name.lower()].append(row)
            for mac in row.macs:
                self._by_mac[mac.lower()].append(row)
            if row.serial:
                self._by_serial[row.serial.lower()].append(row)

    def find(self, agent: AgentObservation) -> ServerRow | None:
        """The one server this Agent is, or ``None``."""
        by_mac = {row.id: row for mac in agent.macs for row in self._by_mac.get(mac.lower(), [])}
        by_serial = {row.id: row for row in self._by_serial.get((agent.serial or "").lower(), [])}
        if agent.bmh:
            named = {row.id: row for row in self._by_name.get(agent.bmh.lower(), [])}
            if len(named) == 1:
                return next(iter(named.values()))
            for narrowed in (named.keys() & by_mac.keys(), named.keys() & by_serial.keys()):
                if len(narrowed) == 1:
                    return named[next(iter(narrowed))]
            if named:
                return None
        for candidates in (by_mac, by_serial):
            if len(candidates) == 1:
                return next(iter(candidates.values()))
        return None
