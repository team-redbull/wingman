"""A pool's free servers, ready or needing a fix, and its total (ADR-0057's 3.38.0 amendment)."""

from __future__ import annotations

import pytest

from wingman_day1.domain.add_server import AddServerRequest, MaxHealth
from wingman_day1.domain.infra_env_pools import InfraEnvObservation, Pool
from wingman_day1.domain.inventory import (
    NO_TIER,
    candidates,
    health_problems,
    install_tier,
    mce_inventory,
    named_refusals,
)
from wingman_day1.domain.servers import ServerRow

MCE = "ocp4-prod-mce-five-a"
R650 = "r650-mtl-az1"
R760 = "r760-mtl-az1"
R760_AZ2 = "r760-mtl-az2"
R650_NAMES = "ocp-r650-mtl-five"
R760_NAMES = "ocp-r760-mtl-five"


def pool(name: str) -> Pool:
    flavor, size, zone = name.split("-")
    labels = {"redbull.io/flavor": flavor, "redbull.io/size": size, "redbull.io/site": "five",
              "topology.kubernetes.io/zone": zone}  # fmt: skip
    return Pool.observed(InfraEnvObservation(name, labels))


def free(name: str, **fields: object) -> ServerRow:
    """A free server, in az1 unless ``zone`` says otherwise."""
    values: dict[str, object] = {"id": f"srv_{name}", "name": name, "state": "AVAILABLE"}
    values["health"], values["zone"] = "HEALTHY", "az1"
    values.update(fields)
    return ServerRow(**values)  # ty: ignore[invalid-argument-type]


def agent(name: str) -> ServerRow:
    return ServerRow(id=f"srv_{name}", name=name, state="INSTALLED_TO_INVENTORY", health="HEALTHY",
                     mce=MCE)  # fmt: skip


# ── Why a server needs a fix ─────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("fields", "problems"),
    [
        ({}, ()),
        ({"health": "WARNING"}, ("health WARNING",)),
        ({"health": "CRITICAL"}, ("health CRITICAL",)),
        ({"health": "UNKNOWN", "reachable": False}, ("health UNKNOWN", "BMC unreachable")),
        ({"reachable": False}, ("BMC unreachable",)),
        ({"stale": True}, ()),
    ],
)
def test_a_server_needs_a_fix_for_its_health_or_its_bmc_and_nothing_else(
    fields: dict[str, object], problems: tuple[str, ...]
) -> None:
    assert health_problems(free("x", **fields)) == problems


# ── Counting a pool ──────────────────────────────────────────────────────────


def test_a_pools_offered_free_servers_are_ready_or_need_a_fix_and_the_rest_are_neither() -> None:
    rows = [
        agent(f"{R650_NAMES}-in-pool"),
        free(f"{R650_NAMES}-ok"),
        free(f"{R650_NAMES}-sick", health="CRITICAL"),
        free(f"{R650_NAMES}-gone", reachable=False),
        free(f"{R650_NAMES}-locked", reserved_by="add-server-to-mce", health="CRITICAL"),
        free(f"{R650_NAMES}-maint", maintenance=True),
        free(f"{R650_NAMES}-contested", contested_with="ocp4-prod-other-five-a"),
        free(f"{R760_NAMES}-other", health="CRITICAL"),
    ]
    [counted] = mce_inventory("five", MCE, rows, pools=[pool(R650)]).pools
    assert (counted.available, counted.ready, counted.needs_fix) == (1, 1, 2)
    assert counted.total == 4, "available + ready + needs fix; locked, maintenance, contested out"


def test_the_pool_of_no_infra_env_has_no_free_servers_and_its_total_is_its_available() -> None:
    found = mce_inventory("five", MCE, [agent("ocp-mystery-1")], pools=[pool(R650)])
    none = next(p for p in found.pools if p.infra_env is None)
    assert (none.ready, none.needs_fix, none.total) == (None, None, 1)


def test_an_mce_counts_a_free_server_drawn_by_two_of_its_pools_once() -> None:
    labels = {"redbull.io/flavor": "r760", "redbull.io/size": "mtl", "redbull.io/site": "five"}
    unzoned = Pool.observed(InfraEnvObservation("r760-mtl-old", labels))
    rows = [
        agent(f"{R650_NAMES}-in-pool"),
        free(f"{R760_NAMES}-both"),  # az1's pool and the unzoned one both draw it
        free(f"{R760_NAMES}-sick", health="MAJOR"),
        free(f"{R760_NAMES}-az2", zone="az2"),  # az2's pool and the unzoned one
        free(f"{R650_NAMES}-ok"),
    ]
    pools = [pool(R760), pool(R760_AZ2), unzoned, pool(R650)]
    found = mce_inventory("five", MCE, rows, pools=pools)
    by_env = {p.infra_env: p for p in found.pools}
    assert (by_env[R760].ready, by_env[R760].needs_fix) == (1, 1)
    assert (by_env[R760_AZ2].ready, by_env[R760_AZ2].needs_fix) == (1, 0)
    assert (by_env["r760-mtl-old"].ready, by_env["r760-mtl-old"].needs_fix) == (2, 1)
    assert (found.ready, found.needs_fix) == (3, 1)
    assert found.total == 1 + 3 + 1


def test_an_mce_with_no_pools_has_nothing_free() -> None:
    found = mce_inventory("five", MCE, [free(f"{R650_NAMES}-ok")], pools=[])
    assert (found.ready, found.needs_fix, found.total) == (0, 0, 0)


# ── A pool's servers, for the list and the picker ────────────────────────────


def test_candidates_list_the_ready_then_those_that_need_a_fix_then_the_rest() -> None:
    rows = [
        free(f"{R650_NAMES}-a-locked", reserved_by="add-server-to-mce"),
        free(f"{R650_NAMES}-b-sick", health="CRITICAL", reachable=False),
        free(f"{R650_NAMES}-c-ok"),
        free(f"{R650_NAMES}-d-warning", health="WARNING"),
        free(f"{R650_NAMES}-e-ok"),
    ]
    found = candidates(rows, pool(R650))
    assert [(c.row.name.split("-")[-2], c.ready, c.offered) for c in found] == [
        ("c", True, True),
        ("e", True, True),
        ("b", False, True),
        ("d", False, True),
        ("a", False, False),
    ]
    sick = found[2]
    assert sick.health_problems == ("health CRITICAL", "BMC unreachable")
    assert (sick.offered, sick.max_health) == (True, None), "it needs a fix, and no tier takes it"


# ── max_health: the tier a named install asks (ADR-0057's 2026-12-05 amendment) ──


@pytest.mark.parametrize(
    ("fields", "tier"),
    [
        ({}, MaxHealth.HEALTHY),
        ({"health": "WARNING"}, MaxHealth.WARNING),
        ({"health": "MAJOR"}, MaxHealth.MAJOR),
        ({"health": "CRITICAL"}, MaxHealth.CRITICAL),
        ({"health": "UNKNOWN"}, None),
        ({"reachable": False}, None),
        ({"health": "MAJOR", "reachable": False}, None),
    ],
)
def test_a_named_install_asks_the_servers_own_tier_and_none_takes_an_unreachable_bmc(
    fields: dict[str, object], tier: MaxHealth | None
) -> None:
    assert install_tier(free("x", **fields)) == tier


def test_a_candidate_offers_its_tier_only_when_it_is_offered() -> None:
    found = candidates(
        [free(f"{R650_NAMES}-a", health="MAJOR"), free(f"{R650_NAMES}-b", health="MAJOR",
                                                       maintenance=True)],
        pool(R650),
    )  # fmt: skip
    assert [(c.row.name[-1], c.max_health) for c in found] == [
        ("a", MaxHealth.MAJOR),
        ("b", None),
    ]


def test_a_server_no_tier_takes_is_refused_by_name_and_one_a_tier_takes_is_not() -> None:
    rows = [free("gone", reachable=False), free("unread", health="UNKNOWN"),
            free("sick", health="CRITICAL")]  # fmt: skip
    assert named_refusals(["gone", "unread", "sick"], rows) == [
        f"gone: BMC unreachable, {NO_TIER}",
        f"unread: health UNKNOWN, {NO_TIER}",
    ]


def test_a_tier_accepts_itself_and_every_better_one() -> None:
    assert [t for t in MaxHealth if MaxHealth.MAJOR.accepts(t)] == [
        MaxHealth.HEALTHY,
        MaxHealth.WARNING,
        MaxHealth.MAJOR,
    ]
    assert not MaxHealth.HEALTHY.accepts(MaxHealth.WARNING)


def test_a_request_asks_below_healthy_for_a_pool_draw_or_named_servers() -> None:
    drawn = AddServerRequest(MCE, R650, None, count=2, max_health=MaxHealth.WARNING)
    named = AddServerRequest(MCE, R650, None, server_names=("x",), max_health=MaxHealth.CRITICAL)
    assert (drawn.max_health, named.max_health) == (MaxHealth.WARNING, MaxHealth.CRITICAL)
    assert AddServerRequest(MCE, R650, None, count=2).max_health is MaxHealth.HEALTHY
