"""Inventory Management's routes, as docs/notes/2026-11-13-inventory-management-api.md says."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.domain.errors import (
    AddServerAlreadyRunningError,
    AddServerRefusedError,
    AmbiguousStartError,
    WorkflowsUnavailableError,
)
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.infrastructure.fakes.add_server import FakeAddServerWorkflow
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.fleet import load_fleet
from wingman_day1.infrastructure.fakes.hub import FakeHubApi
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
"""An InfraEnv of the naming convention, labelled flavor r650, size mtl, site site1."""
LEGACY = "dell-r650-site1-96c-768gb"
"""An InfraEnv made before the convention: no agentLabels."""
POOL = f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/{R650}"
FREE = "ocp-r650-mtl-site1-dlfake0811"
LOCKED = "ocp-r650-mtl-site1-dlfake0812"
DONOR = "ocp-r650-mtl-site1-dlfake0813"
URLS = {
    "SERVER_SCAN_URL": "http://server-scan-api.inventory.svc:8000",
    "WORKFLOWS_API_URL": "http://workflows-orchestrator-api.redbull-workflows.svc:8080",
}


class FixedClock:
    def __call__(self) -> datetime:
        return datetime(2026, 11, 13, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
async def _no_server_limit(support: Any, gitlab: InMemoryGitLab) -> None:
    """These tests are about the add-server workflow: the fixture's server limit is not theirs.

    The fake fleet's site1-a is over it (ADR-0076); ``test_policy_limits_api.py`` keeps it.
    """
    await support.without_server_limit(gitlab)


@pytest.fixture
def inventory() -> FakeServerInventory:
    rows = load_fleet(default_fleet_file())[0]
    demo = load_inventory_demo(default_inventory_file(), now=FixedClock()())
    return FakeServerInventory([*rows, *demo.rows])


@pytest.fixture
def workflow(inventory: FakeServerInventory) -> FakeAddServerWorkflow:
    labels = load_agent_labels(default_mce_file())
    return FakeAddServerWorkflow(inventory, clock=FixedClock(), agent_labels=labels)


@pytest.fixture
def mce() -> FakeHubApi:
    rows = load_fleet(default_fleet_file())[0]
    return load_fake_mce(default_mce_file(), servers=rows, naming=HostedClusterNaming())


async def serve(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


def app_of(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    *,
    hub: FakeHubApi | None,
    inventory: FakeServerInventory | None,
    workflow: FakeAddServerWorkflow | None,
    **settings: object,
) -> FastAPI:
    return support.build_app(
        gitlab=gitlab,
        hub=hub,
        identity=None,
        day2=FakeDay2Addons(),
        clock=clock,
        inventory=inventory,
        add_server=workflow,
        **({"SERVER_SCAN_URL": URLS["SERVER_SCAN_URL"]} if inventory else {}),
        **({"WORKFLOWS_API_URL": URLS["WORKFLOWS_API_URL"]} if workflow else {}),
        **settings,
    )


@pytest.fixture
async def fleet(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    mce: FakeHubApi,
    inventory: FakeServerInventory,
    workflow: FakeAddServerWorkflow,
) -> AsyncIterator[httpx.AsyncClient]:
    app = app_of(
        support, gitlab, clock, hub=mce, inventory=inventory, workflow=workflow,
        DAY1_ADD_SERVERS=True,
    )  # fmt: skip
    async for client in serve(app):
        yield client


# ── Reads ────────────────────────────────────────────────────────────────────


async def test_every_mce_is_counted_by_pool_as_server_scan_reports_it(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    response = await fleet.get("/api/day1/inventory", headers=auth(support.ALICE))
    assert response.status_code == 200
    body = response.json()
    assert body["add_servers"] == {"available": True, "detail": None}
    assert body["runs"] == {"available": True, "detail": None}
    site1_a = next(m for m in body["mces"] if m["mce"] == SITE1_A)
    assert (site1_a["infra_envs_from"], site1_a["infra_envs_error"]) == ("mce", None)
    assert (site1_a["site"], site1_a["known"]) == ("site1", True)
    assert (site1_a["servers"], site1_a["in_clusters"], site1_a["available"]) == (23, 12, 11)
    pools = {p["infra_env"]: p for p in site1_a["pools"]}
    assert pools[R650] == {
        "infra_env": R650,
        "available": 0,
        "usable": 0,
        "hardware": [],
        "ready": 1,
        "needs_fix": 1,
        "total": 2,
        "server_prefix": "ocp-r650-mtl-site1-",
        "zone": "az1",
        "no_zone": 0,
        "label_problems": [],
        "used": [],
        "herzi": {
            "ignored": False,
            "paused": False,
            "blocked_until": None,
            "no_hardware_since": None,
        },
    }
    az1, az2 = pools["r760-mtl-az1"], pools["r760-mtl-az2"]
    assert (az1["ready"], az1["no_zone"]) == (4, 1), "herzi's pool can grow, from az1's servers"
    assert (az2["ready"], az2["no_zone"]) == (2, 1), "each zone draws its own servers"
    assert (site1_a["ready"], site1_a["needs_fix"]) == (7, 2), "a server with no zone is in none"
    legacy = pools[LEGACY]
    assert (legacy["server_prefix"], legacy["ready"], legacy["needs_fix"]) == (None, None, None)
    assert legacy["label_problems"] == [
        "redbull.io/flavor is missing",
        "redbull.io/size is missing",
        "redbull.io/site is missing",
    ], "the workflow refuses a pool draw into it"
    assert pools[None]["available"] == 11, "no InfraEnv's labels name a server made before them"
    unknown = next(m for m in body["mces"] if m["mce"] == "ocp4-prod-mce-site1-c")
    assert unknown["known"] is False


async def test_a_pools_candidates_show_the_lock_and_offer_no_locked_server(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    response = await fleet.get(f"{POOL}/candidates", headers=auth(support.ALICE))
    assert response.status_code == 200
    found = {c["name"]: c for c in response.json()["candidates"]}
    assert found[FREE]["offered"] is True
    assert found[LOCKED]["offered"] is False
    assert found[LOCKED]["lock"] == {
        "holder": "add-server-to-mce",
        "mce": "ocp4-prod-mce-site1-b",
        "infra_env": "r650-mtl-az2",
        "expires_at": "2026-11-13T18:00:00+00:00",
    }
    assert found[DONOR]["why_not"] == "in maintenance"
    assert set(found[FREE]) == {
        "id", "name", "vendor", "model", "health", "lock", "offered", "why_not", "ready",
        "health_problems", "max_health",
    }  # fmt: skip


async def test_an_unknown_mce_is_not_found_and_an_infra_env_must_be_a_dns_label(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    response = await fleet.get(
        "/api/day1/inventory/mces/ocp4-nope/infra-envs/x/candidates", headers=auth(support.ALICE)
    )
    assert (response.status_code, response.json()["code"]) == (404, "NOT_FOUND")
    response = await fleet.get(
        f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/Not_A_Label/candidates",
        headers=auth(support.ALICE),
    )
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR")
    response = await fleet.get(
        f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/nope/candidates",
        headers=auth(support.ALICE),
    )
    body = response.json()
    assert (response.status_code, body["server_prefix"]) == (200, None)
    assert FREE in {c["name"] for c in body["candidates"]}, "the workflow judges the InfraEnv"


async def test_a_pools_candidates_are_the_servers_its_labels_name(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = (await fleet.get(f"{POOL}/candidates", headers=auth(support.ALICE))).json()
    assert (body["server_prefix"], body["label_problems"]) == ("ocp-r650-mtl-site1-", [])
    assert {c["name"] for c in body["candidates"]} == {FREE, LOCKED, DONOR,
                                                       "ocp-r650-mtl-site1-dlfake0815"}  # fmt: skip
    legacy = f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/{LEGACY}/candidates"
    body = (await fleet.get(legacy, headers=auth(support.ALICE))).json()
    assert body["server_prefix"] is None and len(body["label_problems"]) == 3
    assert FREE in {c["name"] for c in body["candidates"]}, "every free server: not filtered"
    assert (body["zone"], body["no_zone"]) == (None, 0)


async def test_a_zoned_pools_candidates_are_its_zones_and_those_with_no_zone_are_counted(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    az2 = f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/r760-mtl-az2/candidates"
    body = (await fleet.get(az2, headers=auth(support.ALICE))).json()
    assert (body["zone"], body["no_zone"]) == ("az2", 1)
    assert {c["name"] for c in body["candidates"]} == {
        "ocp-r760-mtl-site1-dlfake0805",
        "ocp-r760-mtl-site1-dlfake0806",
    }, "az1's servers and the one with no zone are not az2's draw"


async def test_a_named_install_may_name_a_server_of_another_pool(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, workflow: FakeAddServerWorkflow
) -> None:
    other = "ocp-r760-mtl-site1-dlfake0801"
    response = await fleet.post(
        f"{POOL}/add-servers", json={"server_names": [other]}, headers=auth(support.ALICE)
    )
    assert response.status_code == 202, "the workflow does not match a named server to the pool"
    assert workflow.starts[0].server_names == (other,)


async def test_the_runs_say_who_may_have_started_them(
    fleet: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    await fleet.post(f"{POOL}/add-servers", json={"count": 1}, headers=auth(support.ALICE))
    await fleet.post(
        f"{POOL}/add-servers", json={"server_names": [FREE]}, headers=auth(support.ALICE)
    )
    response = await fleet.get("/api/day1/inventory/runs", headers=auth(support.ALICE))
    assert response.status_code == 200
    named, pool = response.json()["runs"]
    assert (named["origin"], named["server_name"], named["slot"]) == ("named", FREE, None)
    assert (pool["origin"], pool["infra_env"], pool["slot"]) == ("pool", R650, 1)
    assert (pool["mce"], pool["status"], pool["phase"]) == (
        SITE1_A,
        "running",
        "validating-infraenv",
    )


async def test_runs_are_listed_from_the_orchestrator_alone(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    mce: FakeHubApi,
    inventory: FakeServerInventory,
    workflow: FakeAddServerWorkflow,
    auth: Auth,
) -> None:
    """A run names its server as the workflow does; server-scan down changes nothing here."""

    def fresh() -> FastAPI:  # a new day1, so nothing of server-scan is cached
        return app_of(
            support, gitlab, clock, hub=mce, inventory=inventory, workflow=workflow,
            DAY1_ADD_SERVERS=True,
        )  # fmt: skip

    async for client in serve(fresh()):
        await client.post(
            f"{POOL}/add-servers", json={"server_names": [FREE]}, headers=auth(support.ALICE)
        )
    inventory.unavailable = True
    async for client in serve(fresh()):
        response = await client.get("/api/day1/inventory/runs", headers=auth(support.ALICE))
    assert response.status_code == 200
    ((run),) = response.json()["runs"]
    assert run["server_name"] == FREE
    assert "server_id" not in run


# ── Starting ─────────────────────────────────────────────────────────────────


async def test_a_start_by_count_is_202_and_sent_once(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, workflow: FakeAddServerWorkflow
) -> None:
    response = await fleet.post(
        f"{POOL}/add-servers", json={"count": 2}, headers=auth(support.ALICE)
    )
    assert response.status_code == 202
    body = response.json()
    assert (body["started"], body["already_running"], body["failed"]) == (2, 0, 0)
    assert [r["slot"] for r in body["runs"]] == [1, 2]
    [sent] = workflow.starts
    assert (sent.mce, sent.infra_env, sent.count, sent.namespace) == (SITE1_A, R650, 2, None)


async def test_a_named_start_sends_server_scans_spelling(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, workflow: FakeAddServerWorkflow
) -> None:
    response = await fleet.post(
        f"{POOL}/add-servers", json={"server_names": [FREE.lower()]}, headers=auth(support.ALICE)
    )
    assert response.status_code == 202
    assert workflow.starts[0].server_names == (FREE,)


async def test_a_locked_server_is_refused_for_a_named_install_and_nothing_starts(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, workflow: FakeAddServerWorkflow
) -> None:
    response = await fleet.post(
        f"{POOL}/add-servers",
        json={"server_names": [FREE, LOCKED]},
        headers=auth(support.ALICE),
    )
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR")
    assert response.json()["details"]["problems"] == [
        f"{LOCKED}: locked by add-server-to-mce until 2026-11-13T18:00:00+00:00"
    ]
    assert workflow.starts == []


@pytest.mark.parametrize(
    "body",
    [{}, {"count": 1, "server_names": [FREE]}, {"count": 0}, {"count": 21}, {"server_names": []}],
)
async def test_a_body_with_neither_or_both_or_out_of_range_is_422(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, body: dict[str, object]
) -> None:
    response = await fleet.post(f"{POOL}/add-servers", json=body, headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR")


@pytest.mark.parametrize(
    ("error", "status", "code"),
    [
        (AddServerAlreadyRunningError("every slot busy"), 409, "ADD_SERVER_ALREADY_RUNNING"),
        (AddServerRefusedError("refused", ["count: too many"]), 422, "VALIDATION_ERROR"),
        (WorkflowsUnavailableError("nothing was started"), 502, "DEPENDENCY_UNAVAILABLE"),
        (AmbiguousStartError("no answer: look at the runs"), 504, "AMBIGUOUS_WRITE"),
    ],
)
async def test_the_orchestrators_answers_become_problems(
    fleet: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflow: FakeAddServerWorkflow,
    error: Exception,
    status: int,
    code: str,
) -> None:
    workflow.fail_start = error  # ty: ignore[invalid-assignment]
    response = await fleet.post(
        f"{POOL}/add-servers", json={"count": 1}, headers=auth(support.ALICE)
    )
    assert (response.status_code, response.json()["code"]) == (status, code)
    assert len(workflow.starts) == 1, "never retried"


# ── Who, and when it is off ──────────────────────────────────────────────────


async def test_only_admins_read_and_add(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, workflow: FakeAddServerWorkflow
) -> None:
    """herzi fills the customers' demand: a viewer never reads the inventory (ADR-0067)."""
    viewer = auth(support.VIEWER)
    for path in ("/api/day1/inventory", "/api/day1/inventory/runs", f"{POOL}/candidates"):
        assert (await fleet.get(path, headers=auth(support.ALICE))).status_code == 200, path
        response = await fleet.get(path, headers=viewer)
        assert (response.status_code, response.json()["code"]) == (403, "FORBIDDEN"), path
        assert (await fleet.get(path)).status_code == 401, f"{path} needs a session"
    response = await fleet.post(f"{POOL}/add-servers", json={"count": 1}, headers=viewer)
    assert (response.status_code, response.json()["code"]) == (403, "FORBIDDEN")
    assert workflow.starts == []


async def test_without_server_scan_the_page_is_not_available(
    support: Any, gitlab: InMemoryGitLab, clock: Any, mce: FakeHubApi, auth: Auth
) -> None:
    app = app_of(support, gitlab, clock, hub=mce, inventory=None, workflow=None)
    async for client in serve(app):
        response = await client.get("/api/day1/inventory", headers=auth(support.ALICE))
        assert (response.status_code, response.json()["code"]) == (501, "FEATURE_DISABLED")
        assert "SERVER_SCAN_URL" in response.json()["detail"]


async def test_adding_off_says_why_and_answers_501_and_runs_need_the_orchestrator(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    mce: FakeHubApi,
    inventory: FakeServerInventory,
    workflow: FakeAddServerWorkflow,
    auth: Auth,
) -> None:
    admin = auth(support.ALICE)
    app = app_of(support, gitlab, clock, hub=mce, inventory=inventory, workflow=workflow)
    async for client in serve(app):
        body = (await client.get("/api/day1/inventory", headers=admin)).json()
        assert body["add_servers"]["available"] is False
        assert "DAY1_ADD_SERVERS" in body["add_servers"]["detail"]
        response = await client.post(f"{POOL}/add-servers", json={"count": 1}, headers=admin)
        assert (response.status_code, response.json()["code"]) == (501, "FEATURE_DISABLED")
    app = app_of(support, gitlab, clock, hub=mce, inventory=inventory, workflow=None)
    async for client in serve(app):
        body = (await client.get("/api/day1/inventory", headers=admin)).json()
        assert body["runs"]["available"] is False
        response = await client.get("/api/day1/inventory/runs", headers=admin)
        assert (response.status_code, response.json()["code"]) == (501, "FEATURE_DISABLED")
    assert workflow.starts == []


async def test_server_scan_down_is_502(
    fleet: httpx.AsyncClient, auth: Auth, support: Any, inventory: FakeServerInventory
) -> None:
    inventory.unavailable = True
    response = await fleet.get("/api/day1/inventory", headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (502, "DEPENDENCY_UNAVAILABLE")


class MovingClock:
    def __init__(self) -> None:
        self.now = datetime(2026, 11, 13, 12, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


async def test_a_reused_slot_shows_its_read_on_the_newest_run_only(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    mce: FakeHubApi,
    inventory: FakeServerInventory,
    auth: Auth,
) -> None:
    moving = MovingClock()
    labels = load_agent_labels(default_mce_file())
    workflow = FakeAddServerWorkflow(inventory, clock=moving, phase_seconds=1, agent_labels=labels)
    app = app_of(
        support, gitlab, clock, hub=mce, inventory=inventory, workflow=workflow,
        DAY1_ADD_SERVERS=True,
    )  # fmt: skip
    admin = auth(support.ALICE)
    pool = f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/r760-mtl-az1"
    async for client in serve(app):
        await client.post(f"{pool}/add-servers", json={"count": 1}, headers=admin)
        moving.now += timedelta(minutes=5)
        await client.get("/api/day1/inventory", headers=admin)  # the first run completes
        await client.post(f"{pool}/add-servers", json={"count": 1}, headers=admin)
        moving.now += timedelta(seconds=1.5)
        newer, older = (await client.get("/api/day1/inventory/runs", headers=admin)).json()["runs"]
    assert newer["workflow_id"] == older["workflow_id"], "the pool's first slot, twice"
    assert (newer["status"], newer["phase"]) == ("running", "acquiring-server")
    assert newer["server_name"] == "ocp-r760-mtl-site1-dlfake0802"
    assert (older["status"], older["phase"], older["server_name"]) == ("completed", None, None)
