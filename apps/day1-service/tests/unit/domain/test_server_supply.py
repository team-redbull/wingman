"""server-scan's servers by node type and site, per zone once it says (ADR-0072, 2026-12-03)."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from wingman_day1.domain.node_types import ServerName, parse_server
from wingman_day1.domain.server_supply import (
    NodeTypeServers,
    ServerCount,
    ZoneServers,
    supply,
    zones_known,
)
from wingman_day1.domain.servers import ServerRow


def server(name: str, state: str = "AVAILABLE", **fields: object) -> ServerRow:
    values: dict[str, object] = {"id": f"srv_{name}", "name": name, "state": state}
    values["health"] = "HEALTHY"
    values.update(fields)
    return ServerRow(**values)  # ty: ignore[invalid-argument-type]


@pytest.mark.parametrize(
    ("name", "parsed"),
    [
        ("ocp-c200-mtl-five-fch2145v1ab", ServerName("c200", "mtl", "five", "fch2145v1ab")),
        ("ocp-c200-kv32-five-k7q2m9xd", ServerName("c200", "kv32", "five", "k7q2m9xd")),
        ("ocp-c200n-mtl-site1-FCH2145V1AB", ServerName("c200n", "mtl", "site1", "FCH2145V1AB")),
        ("ocp-dell-r660-site1-128c-1024gb-DLFAKE0101", None),
        ("ocp-hp-gen11-site1-64c-HPFAKE0801", None),
        ("ocp-c200-mtl-bat-yam-fch2145v1ab", None),
        ("ocp-c200-kv0-five-k7q2m9xd", None),
        ("ocp-c200-mtl-five-", None),
        ("c200-mtl-five-fch2145v1ab", None),
        ("ocp-C200-mtl-five-fch2145v1ab", None),
        ("ocp-c200-mtl-Five-fch2145v1ab", None),
    ],
)
def test_a_server_name_is_ocp_flavor_size_site_serial(name: str, parsed: ServerName | None) -> None:
    """The convention's server: the pool draw's prefix (its site one word) and its serial."""
    assert parse_server(name) == parsed


def test_a_servers_node_type_is_its_flavor_and_size_whatever_its_zone() -> None:
    found = parse_server("ocp-r760-mtl-site1-dlfake0801")
    assert found is not None and found.node_type == "r760-mtl"


def test_a_servers_name_gives_its_node_type_and_site() -> None:
    rows = [
        server("ocp-c200-mtl-site1-a1"),
        server("ocp-c200-mtl-site1-a2"),
        server("ocp-c200-mtl-site2-b1"),
        server("ocp-c200-kv32-site1-k7q2m9xd"),
        server("ocp-dell-r660-site1-128c-1024gb-DL01"),
    ]
    found = {(t.node_type, t.site): t.available for t in supply(rows)}
    assert found == {
        ("c200-kv32", "site1"): ServerCount(1, 0),
        ("c200-mtl", "site1"): ServerCount(2, 0),
        ("c200-mtl", "site2"): ServerCount(1, 0),
    }, "a name off the convention serves no node type"


def test_available_is_in_no_mce_and_free_of_the_workflows_safety_refusals() -> None:
    """Ready as a pool draw picks; needs a fix when unhealthy or unreachable; the rest: total."""
    rows = [
        server("ocp-c200-mtl-five-a1"),
        server("ocp-c200-mtl-five-a2", health="CRITICAL"),
        server("ocp-c200-mtl-five-a3", reachable=False),
        server("ocp-c200-mtl-five-a4", "INSTALLED_TO_INVENTORY"),
        server("ocp-c200-mtl-five-a5", "INSTALLED"),
        server("ocp-c200-mtl-five-a6", maintenance=True),
        server("ocp-c200-mtl-five-a7", contested_with="ocp4-prod-x-five-a"),
        server(
            "ocp-c200-mtl-five-a8",
            reserved_by="add-server-to-mce",
            reserved_until=datetime(2026, 12, 3, tzinfo=UTC),
        ),
    ]
    assert supply(rows) == (
        NodeTypeServers("c200-mtl", "five", total=8, any_zone=ServerCount(ready=1, needs_fix=2)),
    )


def test_until_server_scan_records_zones_every_count_is_any_zones() -> None:
    rows = [server("ocp-c200-mtl-five-a1"), server("ocp-c200-mtl-five-a2")]
    assert not zones_known(rows)
    (found,) = supply(rows)
    assert (found.zones, found.any_zone) == ((), ServerCount(2, 0))


def test_a_zone_server_scan_records_is_counted_in_it_and_the_rest_in_any_zone() -> None:
    rows = [
        server("ocp-c200-mtl-five-a1", zone="az2"),
        server("ocp-c200-mtl-five-a2", zone="az10"),
        server("ocp-c200-mtl-five-a3", zone="az2", health="WARNING"),
        server("ocp-c200-mtl-five-a4"),
        server("ocp-c200-mtl-five-a5", "INSTALLED", zone="az1"),
    ]
    assert zones_known(rows)
    (found,) = supply(rows)
    assert found.zones == (
        ZoneServers("az2", ServerCount(1, 1)),
        ZoneServers("az10", ServerCount(1, 0)),
    ), "natural zone order; an installed server counts in no zone"
    assert found.any_zone == ServerCount(1, 0)
    assert (found.total, found.available) == (5, ServerCount(3, 1))


def test_a_site_keeps_its_own() -> None:
    rows = [server("ocp-c200-mtl-five-a1"), server("ocp-c200-mtl-six-b1")]
    assert [t.site for t in supply(rows, site="five")] == ["five"]
    assert supply(rows, site="seven") == ()
