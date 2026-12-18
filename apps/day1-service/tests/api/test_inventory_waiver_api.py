"""Ready and Needs fix, the totals, and installing below HEALTHY (ADR-0057, 3.38.0 and 2026-12-05).

A pool's offered free servers are ready (a pool draw could pick them) or
need a fix (unhealthy or unreachable in server-scan). The workflow's
``max_health`` accepts a tier below HEALTHY, for a named install or a pool
draw (best tier first); no tier takes a BMC server-scan cannot reach, so
day1 refuses that one by name.
"""

from __future__ import annotations

import dataclasses
import logging
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.domain.add_server import MaxHealth
from wingman_day1.domain.inventory import NO_TIER
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.infrastructure.fakes.add_server import FakeAddServerWorkflow
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.fleet import load_fleet
from wingman_day1.infrastructure.fakes.inventory_demo import (
    default_inventory_file,
    load_agent_labels,
    load_inventory_demo,
)
from wingman_day1.infrastructure.fakes.mce import default_mce_file, load_fake_mce
from wingman_day1.integrations.server_scan.infrastructure.fake import (
    FakeServerInventory,
    default_fleet_file,
)

Auth = Callable[[User], dict[str, str]]
SITE1_A = "ocp4-prod-mce-site1-a"
R650 = "r650-mtl-az1"
POOL = f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/{R650}"
NAMES = "ocp-r650-mtl-site1"
"""What the pool's agentLabels name its servers."""
FREE = f"{NAMES}-dlfake0811"
LOCKED = f"{NAMES}-dlfake0812"
DONOR = f"{NAMES}-dlfake0813"
SICK = f"{NAMES}-dlfake0815"
"""CRITICAL with a reachable BMC in the fixture: it needs a fix; max_health CRITICAL takes it."""


class MovingClock:
    def __init__(self) -> None:
        self.now = datetime(2026, 11, 13, 12, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture(autouse=True)
async def _no_server_limit(support: Any, gitlab: InMemoryGitLab) -> None:
    """These tests are about the add-server workflow: the fixture's server limit is not theirs.

    The fake fleet's site1-a is over it (ADR-0076); ``test_policy_limits_api.py`` keeps it.
    """
    await support.without_server_limit(gitlab)


@pytest.fixture
def moving() -> MovingClock:
    return MovingClock()


@pytest.fixture
def inventory(moving: MovingClock) -> FakeServerInventory:
    rows = load_fleet(default_fleet_file())[0]
    demo = load_inventory_demo(default_inventory_file(), now=moving())
    return FakeServerInventory([*rows, *demo.rows])


@pytest.fixture
def workflow(inventory: FakeServerInventory, moving: MovingClock) -> FakeAddServerWorkflow:
    labels = load_agent_labels(default_mce_file())
    return FakeAddServerWorkflow(inventory, clock=moving, phase_seconds=1, agent_labels=labels)


@pytest.fixture
async def fleet(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    inventory: FakeServerInventory,
    workflow: FakeAddServerWorkflow,
) -> AsyncIterator[httpx.AsyncClient]:
    rows = load_fleet(default_fleet_file())[0]
    hub = load_fake_mce(default_mce_file(), servers=rows, naming=HostedClusterNaming())
    app: FastAPI = support.build_app(
        gitlab=gitlab, hub=hub, identity=None, day2=FakeDay2Addons(), clock=clock,
        inventory=inventory, add_server=workflow, DAY1_ADD_SERVERS=True,
        SERVER_SCAN_URL="http://server-scan-api.inventory.svc:8000",
        WORKFLOWS_API_URL="http://workflows-orchestrator-api.redbull-workflows.svc:8080",
    )  # fmt: skip
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


# ── The counts ───────────────────────────────────────────────────────────────


async def test_a_pool_says_what_is_ready_what_needs_a_fix_and_its_total(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = (await fleet.get("/api/day1/inventory", headers=auth(support.ALICE))).json()
    site1_a = next(m for m in body["mces"] if m["mce"] == SITE1_A)
    pools = {p["infra_env"]: p for p in site1_a["pools"]}
    r650 = pools[R650]
    assert (r650["available"], r650["ready"], r650["needs_fix"], r650["total"]) == (0, 1, 1, 2)
    assert "drawable" not in r650
    none = pools[None]
    assert (none["ready"], none["needs_fix"], none["total"]) == (None, None, none["available"])
    named = [p for p in site1_a["pools"] if p["ready"] is not None]
    assert site1_a["ready"] == sum(p["ready"] for p in named), "each zone draws its own servers"
    assert site1_a["needs_fix"] == sum(p["needs_fix"] for p in named)
    assert site1_a["total"] == site1_a["available"] + site1_a["ready"] + site1_a["needs_fix"]


async def test_a_pools_servers_come_ready_first_then_needing_a_fix_with_why_then_the_rest(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    found = (await fleet.get(f"{POOL}/candidates", headers=auth(support.ALICE))).json()
    listed = [(c["name"], c["ready"], c["offered"]) for c in found["candidates"]]
    assert listed == [
        (FREE, True, True),
        (SICK, False, True),
        (LOCKED, False, False),
        (DONOR, False, False),
    ]
    by_name = {c["name"]: c for c in found["candidates"]}
    assert by_name[SICK]["health_problems"] == ["health CRITICAL"]
    assert (by_name[SICK]["why_not"], by_name[FREE]["health_problems"]) == (None, [])
    tiers = {name: c["max_health"] for name, c in by_name.items()}
    assert tiers == {FREE: "HEALTHY", SICK: "CRITICAL", LOCKED: None, DONOR: None}


# ── max_health ───────────────────────────────────────────────────────────────


async def test_a_pool_draw_takes_a_healthy_server_first_then_one_its_max_health_accepts(
    fleet: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflow: FakeAddServerWorkflow,
    moving: MovingClock,
) -> None:
    admin = auth(support.ALICE)
    body = {"count": 2, "max_health": "CRITICAL"}
    response = await fleet.post(f"{POOL}/add-servers", json=body, headers=admin)
    assert response.status_code == 202
    [sent] = workflow.starts
    assert (sent.count, sent.max_health) == (2, MaxHealth.CRITICAL)
    moving.now += timedelta(seconds=1.5)  # past the phase at which each run takes its server
    runs = (await fleet.get("/api/day1/inventory/runs", headers=admin)).json()["runs"]
    taken = {run["server_name"]: run["health_checks_waived"] for run in runs}
    assert taken == {
        FREE: [],
        SICK: ["server-scan-health: overall CRITICAL, accepted by max_health CRITICAL"],
    }


async def test_a_pool_draw_at_healthy_never_takes_a_server_that_needs_a_fix(
    fleet: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflow: FakeAddServerWorkflow,
    moving: MovingClock,
) -> None:
    admin = auth(support.ALICE)
    response = await fleet.post(f"{POOL}/add-servers", json={"count": 2}, headers=admin)
    assert response.status_code == 202
    assert workflow.starts[0].max_health is MaxHealth.HEALTHY
    moving.now += timedelta(seconds=1.5)
    runs = (await fleet.get("/api/day1/inventory/runs", headers=admin)).json()["runs"]
    assert sorted((r["status"], r["server_name"]) for r in runs) == [
        ("failed", None),
        ("running", FREE),
    ]
    [failed] = [r for r in runs if r["status"] == "failed"]
    assert "within HEALTHY" in failed["error"]


async def test_the_retired_allow_unhealthy_is_422(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, workflow: FakeAddServerWorkflow
) -> None:
    body = {"server_names": [SICK], "allow_unhealthy": True}
    response = await fleet.post(f"{POOL}/add-servers", json=body, headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR")
    assert workflow.starts == []


async def test_a_named_server_that_needs_a_fix_is_installed_at_its_tier_when_asked(
    fleet: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflow: FakeAddServerWorkflow,
    moving: MovingClock,
    caplog: pytest.LogCaptureFixture,
) -> None:
    admin = auth(support.ALICE)
    with caplog.at_level(logging.INFO, logger="wingman_day1.application.inventory"):
        response = await fleet.post(
            f"{POOL}/add-servers",
            json={"server_names": [SICK], "max_health": "CRITICAL"},
            headers=admin,
        )
    assert response.status_code == 202
    [sent] = workflow.starts
    assert (sent.server_names, sent.max_health, sent.count) == ((SICK,), MaxHealth.CRITICAL, None)
    [started] = [r for r in caplog.records if getattr(r, "event", "") == "servers_add_started"]
    assert started.levelno == logging.WARNING
    assert "accepting health down to CRITICAL" in started.getMessage()
    assert "user=alice" in started.getMessage()
    assert getattr(started, "max_health", None) == "CRITICAL"
    moving.now += timedelta(seconds=1.5)  # past the phase at which the run takes its server
    [run] = (await fleet.get("/api/day1/inventory/runs", headers=admin)).json()["runs"]
    assert (run["status"], run["server_name"]) == ("running", SICK)
    assert run["health_checks_waived"] == [
        "server-scan-health: overall CRITICAL, accepted by max_health CRITICAL"
    ]


@pytest.mark.parametrize("asked", [None, "MAJOR"])
async def test_a_tier_the_request_does_not_accept_fails_the_named_run_on_its_health(
    fleet: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflow: FakeAddServerWorkflow,
    moving: MovingClock,
    asked: str | None,
) -> None:
    admin = auth(support.ALICE)
    body: dict[str, object] = {"server_names": [SICK]}
    if asked is not None:
        body["max_health"] = asked
    response = await fleet.post(f"{POOL}/add-servers", json=body, headers=admin)
    assert response.status_code == 202, "day1 starts it: the workflow is the judge"
    assert workflow.starts[0].max_health == MaxHealth(asked or "HEALTHY")
    moving.now += timedelta(seconds=1.5)
    [run] = (await fleet.get("/api/day1/inventory/runs", headers=admin)).json()["runs"]
    assert run["status"] == "failed"
    tier = asked or "HEALTHY"
    assert f"not healthy enough for max_health {tier}: health CRITICAL" in run["error"]
    assert run["health_checks_waived"] == []


async def test_a_server_whose_bmc_is_unreachable_is_refused_by_name_whatever_the_tier(
    fleet: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflow: FakeAddServerWorkflow,
    inventory: FakeServerInventory,
) -> None:
    sick = inventory.by_name(SICK)
    assert sick is not None
    inventory.replace(dataclasses.replace(sick, reachable=False))
    found = (await fleet.get(f"{POOL}/candidates", headers=auth(support.ALICE))).json()
    [listed] = [c for c in found["candidates"] if c["name"] == SICK]
    assert (listed["offered"], listed["ready"], listed["max_health"]) == (True, False, None)
    body = {"server_names": [SICK], "max_health": "CRITICAL"}
    response = await fleet.post(f"{POOL}/add-servers", json=body, headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR")
    assert response.json()["details"]["problems"] == [
        f"{SICK}: health CRITICAL, BMC unreachable, {NO_TIER}"
    ]
    assert workflow.starts == []


async def test_max_health_never_passes_a_safety_refusal_and_needs_an_admin(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, workflow: FakeAddServerWorkflow
) -> None:
    body = {"server_names": [LOCKED], "max_health": "CRITICAL"}
    response = await fleet.post(f"{POOL}/add-servers", json=body, headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR")
    assert response.json()["details"]["problems"] == [
        f"{LOCKED}: locked by add-server-to-mce until 2026-11-13T18:00:00+00:00"
    ]
    body = {"server_names": [SICK], "max_health": "CRITICAL"}
    response = await fleet.post(f"{POOL}/add-servers", json=body, headers=auth(support.VIEWER))
    assert (response.status_code, response.json()["code"]) == (403, "FORBIDDEN")
    assert workflow.starts == []
