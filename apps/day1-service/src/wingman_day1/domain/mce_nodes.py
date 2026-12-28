"""Which free servers may become a node of an MCE's or a seed's own cluster (ADR-0082).

server-scan has the servers, and ``inventory.py`` the rules Install servers
reads them by: free is ``AVAILABLE``, and one that is locked, in maintenance
or contested is a safety refusal. add-server-to-upi takes less than an
install does:

- only a ``HEALTHY`` server whose BMC server-scan reaches: the workflow asks
  server-scan for it at the default ``max_health``, and takes no other;
- only a vendor whose BMC it boots an ISO through: Dell, HP and Cisco
  (Intersight included), never a STANDALONE server or a KubeVirt VM;
- a name that is a DNS label, since the node is named by it.

A **pick** (``ServerPick``) leaves the choice to the workflow: free servers
named ``ocp-<type>-mtl-<site>-…``, in one zone when asked, which server-scan
must have for the server: one it has no zone for is only in a pick from any
zone. One is refused here when fewer such servers are offered than it asks for:
its other runs would only fail.

A server's site is the one of the day1 repo's its name has in it, between
dashes (a site may hold dashes itself, so a name is matched, never split), else
the one its conventional name gives (``ocp-<flavor>-<size>-<site>-<serial>``,
``node_types.parse_server``). A name that gives none, or several, leaves the
server offered at every site: only a person knows where it stands.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final

from wingman_day1.domain.infra_env_pools import NAME_PREFIX, POOL_WORD
from wingman_day1.domain.inventory import AVAILABLE_STATE, DRAW_HEALTH, health_problems, why_not
from wingman_day1.domain.mce_workflows import ServerPick
from wingman_day1.domain.names import dns_label_problems
from wingman_day1.domain.node_types import BARE_METAL, is_zone, parse_server
from wingman_day1.domain.servers import ServerRow

BOOT_VENDORS: Final = frozenset({"cisco", "dell", "hp", "intersight"})
"""The vendors the workflow boots an ISO on, as server-scan writes them, casefolded."""
_PICKED = re.compile(rf"^{NAME_PREFIX}(?P<type>{POOL_WORD})-{BARE_METAL}-(?P<rest>.+)$")
"""A server a pick may take: the site and the serial are the rest."""


@dataclass(frozen=True, slots=True)
class NodeCandidate:
    """A free server, the site its name gives, and why it is not offered (``None``: it is)."""

    row: ServerRow
    site: str | None
    reason: str | None
    server_type: str | None = None
    """The type a pick takes it by (``r760``); ``None``: no pick does, it is only named."""


@dataclass(frozen=True, slots=True)
class Sites:
    """The day1 repo's sites, and the network's site prefix a name may carry (``names.py``)."""

    names: Sequence[str]
    prefix: str = ""

    def of(self, server: str) -> str | None:
        """The site the name ``server`` puts it at; ``None`` when it gives none, or several."""
        name = f"-{server.casefold()}-"
        spelled = {f"{self.prefix}{site}".casefold(): site for site in self.names}
        spelled |= {site.casefold(): site for site in self.names}
        found = [as_named for as_named in spelled if f"-{as_named}-" in name]
        longest = {f for f in found if not any(f != o and f"-{f}-" in f"-{o}-" for o in found)}
        if longest:
            sites = {spelled[as_named] for as_named in longest}
            return sites.pop() if len(sites) == 1 else None
        parsed = parse_server(server)
        return parsed.site if parsed is not None else None


def node_refusal(row: ServerRow) -> str | None:
    """Why the workflow would refuse this server as a node, by the first reason that applies."""
    if row.state != AVAILABLE_STATE:
        return f"{row.state}, not {AVAILABLE_STATE}"
    if (reason := why_not(row)) is not None:
        return reason
    if sick := health_problems(row):
        return f"{', '.join(sick)}: a node must be {DRAW_HEALTH} with a reachable BMC"
    if (row.vendor or "").casefold() not in BOOT_VENDORS:
        return f"vendor {row.vendor or 'unknown'}: the workflow cannot boot it from an ISO"
    if dns_label_problems(row.name.lower(), what="server"):
        return "its name is not a DNS label, which the node's name must be"
    return None


def _repeated(rows: Sequence[ServerRow]) -> set[str]:
    """The names, casefolded, that more than one server has: a start names one server."""
    return {name for name, n in Counter(row.name.casefold() for row in rows).items() if n > 1}


def _reason(row: ServerRow, repeated: set[str]) -> str | None:
    if row.name.casefold() in repeated:
        return "server-scan has several servers of this name"
    return node_refusal(row)


def server_type(name: str, site: str) -> str | None:
    """The type a pick at ``site`` takes ``name`` by; ``None`` for a name it never matches."""
    found = _PICKED.match(name)
    return found["type"] if found and found["rest"].startswith(f"{site}-") else None


def node_candidates(rows: Sequence[ServerRow], *, site: str, sites: Sites) -> list[NodeCandidate]:
    """``site``'s free servers: the offered ones first, a name that gives no site last, by name."""
    repeated = _repeated(rows)
    named = f"{sites.prefix}{site}"
    found = [
        NodeCandidate(row, at, _reason(row, repeated), server_type(row.name, named))
        for row in rows
        if row.state == AVAILABLE_STATE and (at := sites.of(row.name)) in (site, None)
    ]
    return sorted(found, key=lambda c: (c.reason is not None, c.site is None, c.row.name))


def find_node_server(
    rows: Sequence[ServerRow], name: str, *, site: str, sites: Sites
) -> tuple[ServerRow | None, str | None]:
    """The server ``name`` (any case) for a node at ``site``, or ``None`` and why it cannot be."""
    row = next((r for r in rows if r.name.casefold() == name.casefold()), None)
    if row is None:
        return None, "server-scan has no such server"
    at = sites.of(row.name)
    if at is not None and at != site:
        return None, f"its name puts it at {at}, not {site}"
    reason = _reason(row, _repeated(rows))
    return (row, None) if reason is None else (None, reason)


def pick_problems(
    rows: Sequence[ServerRow], pick: ServerPick, *, site: str, sites: Sites
) -> list[str]:
    """Why a pick at ``site`` cannot be served in full; empty when it can."""
    problems: list[str] = []
    if not re.fullmatch(POOL_WORD, pick.server_type):
        problems.append(f"server_type {pick.server_type!r} is not one word of a server's name")
    if pick.zone is not None and not is_zone(pick.zone):
        problems.append(f"zone {pick.zone!r} is not az<number>")
    if problems:
        return problems
    free = sum(
        1
        for candidate in node_candidates(rows, site=site, sites=sites)
        if candidate.reason is None
        and candidate.server_type == pick.server_type
        and pick.zone in (None, candidate.row.zone)
    )
    if free >= pick.count:
        return []
    return [f"{pick.pool}: {free} free at {site}, not the {pick.count} asked for"]
