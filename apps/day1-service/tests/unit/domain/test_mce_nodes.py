"""Which free servers may become a node of an MCE or a seed itself (ADR-0082)."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from wingman_day1.domain.mce_nodes import (
    Sites,
    find_node_server,
    node_candidates,
    node_refusal,
    pick_problems,
    server_type,
)
from wingman_day1.domain.mce_workflows import ServerPick
from wingman_day1.domain.servers import ServerRow

NAME = "ocp-r760-mtl-site1-{}"
SITES = Sites(("site1", "site2"))


def server(serial: str = "a", *, name: str | None = None, **fields: object) -> ServerRow:
    name = name or NAME.format(serial)
    values: dict[str, object] = {"id": f"srv_{name}", "name": name, "state": "AVAILABLE",
                                 "health": "HEALTHY", "vendor": "dell"}  # fmt: skip
    values.update(fields)
    return ServerRow(**values)  # ty: ignore[invalid-argument-type]


@pytest.mark.parametrize("vendor", ["dell", "hp", "cisco", "INTERSIGHT", "Dell"])
def test_a_healthy_free_server_of_a_vendor_the_workflow_boots_is_offered(vendor: str) -> None:
    assert node_refusal(server(vendor=vendor)) is None


@pytest.mark.parametrize(
    ("fields", "reason"),
    [
        ({"state": "INSTALLED"}, "INSTALLED, not AVAILABLE"),
        (
            {"reserved_by": "alice", "reserved_until": datetime(2026, 12, 27, tzinfo=UTC)},
            "locked by alice until 2026-12-27T00:00:00+00:00",
        ),
        ({"maintenance": True}, "in maintenance"),
        ({"contested_with": "other"}, "contested: two clusters claim it"),
        (
            {"health": "WARNING"},
            "health WARNING: a node must be HEALTHY with a reachable BMC",
        ),
        (
            {"reachable": False},
            "BMC unreachable: a node must be HEALTHY with a reachable BMC",
        ),
        ({"vendor": "standalone"}, "vendor standalone: the workflow cannot boot it from an ISO"),
        ({"vendor": "kubevirt"}, "vendor kubevirt: the workflow cannot boot it from an ISO"),
        ({"vendor": None}, "vendor unknown: the workflow cannot boot it from an ISO"),
        ({"name": "rack_12"}, "its name is not a DNS label, which the node's name must be"),
        ({"name": "x" * 64}, "its name is not a DNS label, which the node's name must be"),
    ],
)
def test_every_other_server_says_why_it_is_not(fields: dict[str, object], reason: str) -> None:
    assert node_refusal(server(**fields)) == reason  # ty: ignore[invalid-argument-type]


def test_a_name_in_capitals_is_a_dns_label_once_lowercased() -> None:
    assert node_refusal(server("FCH2145")) is None


def test_candidates_are_the_sites_free_servers_the_offered_ones_first() -> None:
    rows = [
        server("b"),
        server("a", maintenance=True),
        server(name="ocp-r760-mtl-site2-c"),
        server("d", state="INSTALLED_TO_INVENTORY"),
        server(name="blade-7", health="CRITICAL"),
        server(name="blade-3"),
        server("a2"),
    ]
    found = node_candidates(rows, site="site1", sites=SITES)
    assert [(c.row.name, c.site, c.reason is None) for c in found] == [
        (NAME.format("a2"), "site1", True),
        (NAME.format("b"), "site1", True),
        ("blade-3", None, True),
        (NAME.format("a"), "site1", False),
        ("blade-7", None, False),
    ]


def test_a_name_several_servers_have_is_offered_by_none_of_them() -> None:
    twins = [server("a", id="srv_1"), server("A", id="srv_2", state="INSTALLED")]
    [found] = node_candidates(twins, site="site1", sites=SITES)
    assert found.reason == "server-scan has several servers of this name"
    assert find_node_server(twins, NAME.format("a"), site="site1", sites=SITES) == (
        None,
        found.reason,
    )


def test_a_server_is_found_by_name_in_any_case_and_refused_elsewhere() -> None:
    here, there = server("FCH1"), server(name="ocp-r760-mtl-site2-c")
    rows = [here, there, server("m", maintenance=True), server(name="blade-3")]
    assert find_node_server(rows, NAME.format("fch1"), site="site1", sites=SITES) == (here, None)
    assert find_node_server(rows, "BLADE-3", site="site1", sites=SITES) == (rows[3], None)
    for name, reason in {
        there.name: "its name puts it at site2, not site1",
        NAME.format("m"): "in maintenance",
        "nosuch": "server-scan has no such server",
    }.items():
        assert find_node_server(rows, name, site="site1", sites=SITES) == (None, reason)


@pytest.mark.parametrize(
    ("name", "site"),
    [
        ("ocp-r760-mtl-site1-fch1", "site1"),
        ("ocp-hp-gen11-SITE2-64c-512gb-HPFAKE0502", "site2"),
        ("site2-rack-4", "site2"),
        ("blade-7", None),
        ("blade-site12", None),
        ("move-site1-to-site2", None),
        # A site may hold dashes, and hold another site's name
        ("ocp-hp-gen11-site1-north-64c-512gb-1", "site1-north"),
        # On a network whose names carry a prefix, either spelling is the folder's site
        ("ocp-r760-mtl-fsite2-fch1", "site2"),
        # A site the day1 repo does not have is still what the convention says
        ("ocp-r760-mtl-site9-fch1", "site9"),
    ],
)
def test_a_servers_site_is_the_known_one_in_its_name(name: str, site: str | None) -> None:
    assert Sites(("site1", "site1-north", "site2"), "f").of(name) == site


def test_a_server_named_off_the_convention_is_still_refused_at_another_site() -> None:
    there = server(name="ocp-hp-gen11-site2-64c-512gb-1")
    assert node_candidates([there], site="site1", sites=SITES) == []
    refusal = find_node_server([there], there.name, site="site1", sites=SITES)
    assert refusal == (None, "its name puts it at site2, not site1")


@pytest.mark.parametrize(
    ("name", "site", "found"),
    [
        ("ocp-r760-mtl-site1-FCH1", "site1", "r760"),
        ("ocp-r760-mtl-site1-north-fch1", "site1-north", "r760"),
        # The trailing dash: site1 never takes site12's
        ("ocp-r760-mtl-site12-fch1", "site1", None),
        ("ocp-r760-mtl-site2-fch1", "site1", None),
        ("ocp-r760-kv32-site1-fch1", "site1", None),
        ("ocp-dell-r660-site1-128c-1024gb-1", "site1", None),
        ("blade-7", "site1", None),
    ],
)
def test_a_pick_takes_the_servers_the_convention_names(
    name: str, site: str, found: str | None
) -> None:
    assert server_type(name, site) == found


def test_a_candidate_says_the_type_a_pick_takes_it_by() -> None:
    rows = [server("a"), server(name="ocp-hp-gen11-site1-64c-1")]
    found = node_candidates(rows, site="site1", sites=SITES)
    assert {c.row.name: c.server_type for c in found} == {
        NAME.format("a"): "r760",
        "ocp-hp-gen11-site1-64c-1": None,
    }


@pytest.mark.parametrize(
    ("pick", "problems"),
    [
        (ServerPick("r760", "az1", 2), []),
        # One server-scan has no zone for is in a pick from any zone, and in no zone's
        (ServerPick("r760", None, 4), []),
        (ServerPick("r760", None, 5), ["r760-mtl: 4 free at site1, not the 5 asked for"]),
        (ServerPick("r760", "az1", 3), ["r760-mtl-az1: 2 free at site1, not the 3 asked for"]),
        (ServerPick("r650", None, 1), ["r650-mtl: 0 free at site1, not the 1 asked for"]),
        (
            ServerPick("r760-mtl", "zone1", 1),
            [
                "server_type 'r760-mtl' is not one word of a server's name",
                "zone 'zone1' is not az<number>",
            ],
        ),
        (
            ServerPick(".*", None, 1),
            ["server_type '.*' is not one word of a server's name"],
        ),
    ],
)
def test_a_pick_is_refused_when_fewer_are_free_than_it_asks(
    pick: ServerPick, problems: list[str]
) -> None:
    rows = [
        server("a", zone="az1"),
        server("b", zone="az1"),
        server("c", zone="az2"),
        server("d"),
        server("e", zone="az1", maintenance=True),
        server("f", zone="az1", health="WARNING"),
        server(name="ocp-r760-mtl-site2-g", zone="az1"),
    ]
    assert pick_problems(rows, pick, site="site1", sites=SITES) == problems
