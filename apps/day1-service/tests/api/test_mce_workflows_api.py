"""Creating an MCE and adding a node to one, over HTTP, on the fake fleet (ADR-0082)."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.domain.add_server import ListedRun
from wingman_day1.domain.errors import AmbiguousStartError, WorkflowsUnavailableError
from wingman_day1.domain.mce_workflows import BondMode, MceRun, RunKind, ServerPick
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.fleet import load_fleet
from wingman_day1.infrastructure.fakes.inventory_demo import (
    default_inventory_file,
    load_inventory_demo,
)
from wingman_day1.infrastructure.fakes.mce_workflows import FakeMceWorkflows
from wingman_day1.integrations.server_scan.infrastructure.fake import (
    FakeServerInventory,
    default_fleet_file,
)

Auth = Callable[[User], dict[str, str]]
RUNS = "/api/day1/mce-runs"
CREATE = "/api/day1/sites/site1/mces"
SITE1_A = "ocp4-prod-mce-site1-a"
SEED = "ocp4-prod-seed-site1-az1-a"
NEW = "ocp4-prod-mce-site1-d"
NODES = f"/api/day1/mces/{SITE1_A}/nodes"
CANDIDATES = f"/api/day1/mces/{SITE1_A}/node-candidates"
SERVER = "ocp-r760-mtl-site1-dlfake0801"
URLS = {"SERVER_SCAN_URL": "http://server-scan.test", "WORKFLOWS_API_URL": "http://workflows.test"}
BOTH = {"DAY1_CREATE_MCES": True, "DAY1_ADD_MCE_NODES": True}
SECRET_VALUE = "values-never-logged-0001"


class Clock:
    """Stands still until a test moves it, so the caches and the fake runs are predictable."""

    def __init__(self) -> None:
        self.now = datetime(2026, 11, 13, 12, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def frozen_time() -> Clock:
    return Clock()


@pytest.fixture
def inventory(frozen_time: Clock) -> FakeServerInventory:
    rows = load_fleet(default_fleet_file())[0]
    demo = load_inventory_demo(default_inventory_file(), now=frozen_time())
    return FakeServerInventory([*rows, *demo.rows])


@pytest.fixture
def workflows(inventory: FakeServerInventory, frozen_time: Clock) -> FakeMceWorkflows:
    return FakeMceWorkflows(inventory, clock=frozen_time)


async def serve(
    support: Any, gitlab: InMemoryGitLab, clock: Any, **more: object
) -> AsyncIterator[httpx.AsyncClient]:
    app = support.build_app(
        gitlab=gitlab, hub=None, identity=None, day2=FakeDay2Addons(), clock=clock, **more
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


@pytest.fixture
async def api(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    inventory: FakeServerInventory,
    workflows: FakeMceWorkflows,
) -> AsyncIterator[httpx.AsyncClient]:
    """Both settings on, every read uncached (its cache expires at once)."""
    async for client in serve(
        support, gitlab, clock, inventory=inventory, mces=workflows,
        day1_cache_ttl_seconds=0.000001, **URLS, **BOTH,
    ):  # fmt: skip
        yield client


def problem(response: httpx.Response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["code"] == code
    return body


# ── What is offered ──────────────────────────────────────────────────────────


async def test_without_an_orchestrator_the_runs_answer_and_say_why(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    why = (
        "The workflows orchestrator is not configured (WORKFLOWS_API_URL): it creates MCEs and "
        "adds their nodes."
    )
    answer = await client.get(RUNS, headers=alice)
    assert answer.status_code == 200
    off = {"available": False, "detail": why}
    assert answer.json() == {"create": off, "add_node": off, "runs": []}
    node = {"server_names": [SERVER], "root_device": "/dev/sda"}
    for refused in (
        await client.post(CREATE, json={"name": NEW}, headers=alice),
        await client.post(NODES, json=node, headers=alice),
        await client.get(CANDIDATES, headers=alice),
    ):
        assert problem(refused, 501, "FEATURE_DISABLED")["detail"] == why


async def test_each_setting_turns_on_its_own_half_and_neither_asks_the_orchestrator_when_off(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    auth: Auth,
    inventory: FakeServerInventory,
    workflows: FakeMceWorkflows,
) -> None:
    alice = auth(support.ALICE)
    workflows.unavailable = True
    world = {"inventory": inventory, "mces": workflows, **URLS}
    async for client in serve(support, gitlab, clock, **world):
        answer = await client.get(RUNS, headers=alice)
        assert answer.status_code == 200, "nothing is on, so nothing is read"
        assert "DAY1_CREATE_MCES=false" in answer.json()["create"]["detail"]
        assert "DAY1_ADD_MCE_NODES=false" in answer.json()["add_node"]["detail"]
    workflows.unavailable = False
    async for client in serve(support, gitlab, clock, DAY1_CREATE_MCES=True, **world):
        body = (await client.get(RUNS, headers=alice)).json()
        assert (body["create"]["available"], body["add_node"]["available"]) == (True, False)
        problem(await client.get(CANDIDATES, headers=alice), 501, "FEATURE_DISABLED")
        started = await client.post(CREATE, json={"name": NEW}, headers=alice)
        assert started.status_code == 202, started.text


@pytest.mark.parametrize(
    ("method", "path"), [("GET", RUNS), ("GET", CANDIDATES), ("POST", CREATE), ("POST", NODES)]
)
async def test_every_route_is_an_admins(
    api: httpx.AsyncClient, auth: Auth, support: Any, method: str, path: str
) -> None:
    body = {} if method == "POST" else None
    problem(await api.request(method, path, json=body), 401, "UNAUTHORIZED")
    viewer = await api.request(method, path, json=body, headers=auth(support.VIEWER))
    problem(viewer, 403, "FORBIDDEN")


# ── Create ───────────────────────────────────────────────────────────────────


async def test_a_create_starts_the_workflow_logs_who_asked_and_never_the_values(
    api: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflows: FakeMceWorkflows,
    frozen_time: Clock,
    caplog: pytest.LogCaptureFixture,
) -> None:
    alice = auth(support.ALICE)
    values = f"note: {SECRET_VALUE}\n"
    with caplog.at_level(logging.INFO):
        started = await api.post(CREATE, json={"name": NEW, "values": values}, headers=alice)
    assert started.status_code == 202, started.text
    workflow_id = f"create-upi-cluster-{NEW}"
    assert started.json() == {"workflow_id": workflow_id}
    [sent] = workflows.creates
    assert (sent.name, sent.site, sent.values, sent.requested_by) == (
        NEW,
        "site1",
        values,
        "alice",
    )
    [record] = [r for r in caplog.records if getattr(r, "event", "") == "mce_create_started"]
    assert (record.user, record.mce, record.workflow_id) == (  # ty: ignore[unresolved-attribute]
        "alice",
        NEW,
        workflow_id,
    )
    assert SECRET_VALUE not in caplog.text
    frozen_time.now += timedelta(seconds=60)
    [run] = (await api.get(RUNS, headers=alice)).json()["runs"]
    assert run == {
        "workflow_id": workflow_id,
        "kind": "create",
        "mce": NEW,
        "server_name": None,
        "pool": None,
        "status": "running",
        "phase": "awaiting-merge",
        "error": None,
        "requested_by": "alice",
        "merge_request_url": (
            "https://gitlab.example/gitops-day1/platform-config/-/merge_requests/201"
        ),
        "started_at": "2026-11-13T12:00:00+00:00",
        "closed_at": None,
    }
    again = await api.post(CREATE, json={"name": NEW}, headers=alice)
    problem(again, 409, "ALREADY_EXISTS")


async def test_blank_values_are_no_values(
    api: httpx.AsyncClient, auth: Auth, support: Any, workflows: FakeMceWorkflows
) -> None:
    body = {"name": NEW, "values": " \n"}
    started = await api.post(CREATE, json=body, headers=auth(support.ALICE))
    assert started.status_code == 202, started.text
    assert workflows.creates[0].values is None


@pytest.mark.parametrize(
    ("path", "body", "status", "code", "says"),
    [
        ("/api/day1/sites/nosite/mces", {"name": NEW}, 404, "NOT_FOUND", "'nosite'"),
        (CREATE, {"name": SITE1_A}, 409, "ALREADY_EXISTS", "already exists, at site1"),
        (CREATE, {"name": "ocp4-prod-mce-site2-d"}, 422, "VALIDATION_ERROR", "does not follow"),
        (CREATE, {"name": SEED}, 422, "VALIDATION_ERROR", "a seed's name"),
        (CREATE, {"name": NEW, "values": "- a"}, 422, "VALIDATION_ERROR", "document is a list"),
        (CREATE, {"name": NEW, "install_config": {}}, 422, "VALIDATION_ERROR", "install_config"),
        (CREATE, {}, 422, "VALIDATION_ERROR", "name"),
    ],
)
async def test_a_create_the_workflow_would_refuse_is_refused_before_it_is_sent(
    api: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflows: FakeMceWorkflows,
    path: str,
    body: dict[str, object],
    status: int,
    code: str,
    says: str,
) -> None:
    refused = await api.post(path, json=body, headers=auth(support.ALICE))
    problem(refused, status, code)
    assert says in refused.text
    assert workflows.creates == []


async def test_an_mce_of_another_site_takes_its_name_too(
    api: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    gitlab: InMemoryGitLab,
    workflows: FakeMceWorkflows,
) -> None:
    await support.push(
        gitlab, support.DAY1, branch="main", file=f"sites/site2/mces/{NEW}/values.yaml",
        content="mastertag: 4.18.56-x86_64\n",
    )  # fmt: skip
    refused = await api.post(CREATE, json={"name": NEW}, headers=auth(support.ALICE))
    assert "already exists, at site2" in problem(refused, 409, "ALREADY_EXISTS")["detail"]
    assert workflows.creates == []


# ── A node ───────────────────────────────────────────────────────────────────


async def test_the_candidates_are_the_sites_free_servers_and_why_one_is_not_offered(
    api: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    body = (await api.get(CANDIDATES, headers=alice)).json()
    assert (body["mce"], body["site"]) == (SITE1_A, "site1")
    offered = [s for s in body["servers"] if s["reason"] is None]
    assert body["servers"][: len(offered)] == offered, "the offered ones come first"
    assert {
        "name": SERVER,
        "vendor": "dell",
        "model": next(s["model"] for s in offered if s["name"] == SERVER),
        "health": "HEALTHY",
        "reachable": True,
        "site": "site1",
        "server_type": "r760",
        "zone": next(s["zone"] for s in offered if s["name"] == SERVER),
        "reason": None,
    } in offered
    reasons = {s["name"]: s["reason"] for s in body["servers"]}
    assert reasons["ocp-r650-mtl-site1-dlfake0813"] == "in maintenance"
    assert reasons["ocp-r650-mtl-site1-dlfake0812"].startswith("locked by add-server-to-mce")
    assert reasons["ocp-r650-mtl-site1-dlfake0815"].startswith("health CRITICAL")
    # A name off the convention still says its site when it has one of the day1 repo's in it
    assert "ocp-dell-r660-site1-128c-1024gb-DLFAKE0501" in reasons
    assert "ocp-hp-gen11-site2-64c-512gb-HPFAKE0502" not in reasons
    assert {s["site"] for s in body["servers"]} == {"site1"}
    seed = await api.get(f"/api/day1/mces/{SEED}/node-candidates", headers=alice)
    assert seed.json()["servers"] == body["servers"], "a seed takes nodes too"
    unknown = await api.get(f"/api/day1/mces/{NEW}/node-candidates", headers=alice)
    problem(unknown, 404, "NOT_FOUND")


async def test_a_node_runs_and_its_server_leaves_the_free_list(
    api: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflows: FakeMceWorkflows,
    frozen_time: Clock,
    caplog: pytest.LogCaptureFixture,
) -> None:
    alice = auth(support.ALICE)
    body = {"server_names": [SERVER.upper()], "root_device": "/dev/nvme0n1"}
    with caplog.at_level(logging.INFO):
        started = await api.post(NODES, json=body, headers=alice)
    assert started.status_code == 202, started.text
    answered = started.json()
    assert (answered["started"], answered["already_running"], answered["failed"]) == (1, 0, 0)
    assert [r["workflow_id"] for r in answered["runs"]] == [f"add-server-to-upi-{SITE1_A}_{SERVER}"]
    [sent] = workflows.nodes
    assert (sent.servers, sent.bond_mode.value) == ((SERVER,), "802.3ad"), "its own spelling"
    [record] = [r for r in caplog.records if getattr(r, "event", "") == "mce_nodes_add_started"]
    assert (record.user, record.servers) == (  # ty: ignore[unresolved-attribute]
        "alice",
        SERVER,
    )
    problem(await api.post(NODES, json=body, headers=alice), 409, "ALREADY_EXISTS")
    frozen_time.now += timedelta(seconds=60)
    [run] = (await api.get(RUNS, headers=alice)).json()["runs"]
    assert (run["kind"], run["mce"], run["server_name"]) == ("add_node", SITE1_A, SERVER)
    assert (run["status"], run["phase"], run["requested_by"]) == (
        "completed",
        "completed",
        "alice",
    )
    names = [s["name"] for s in (await api.get(CANDIDATES, headers=alice)).json()["servers"]]
    assert SERVER not in names


@pytest.mark.parametrize(
    ("body", "says"),
    [
        ({"root_device": "/dev/disk/by-id/wwn-1"}, "/dev/disk/by-path/<ID_PATH>"),
        ({"root_device": "/dev/sda;x"}, "root_device"),
        ({"bond_mode": "balance-rr"}, "bond_mode"),
        ({"server_names": [SERVER, "ocp-r650-mtl-site1-dlfake0813"]}, "in maintenance"),
        ({"server_names": ["nosuch"]}, "server-scan has no such server"),
        ({"server_names": [SERVER, SERVER.upper()]}, "named twice"),
        ({"server_names": []}, "server_names"),
        ({"server_names": [f"s{n}" for n in range(21)]}, "server_names"),
        ({"server_names": [" "]}, "a server name is empty"),
        ({"count": 2}, "zone and count go with server_type"),
        ({"server_type": "r760"}, "give either server_names or server_type"),
        ({"server_names": None}, "give either server_names or server_type"),
        ({"server_names": None, "server_type": "r999"}, "r999-mtl: 0 free at site1"),
        ({"server_names": None, "server_type": "r760", "zone": "one"}, "is not az<number>"),
        ({"server_names": None, "server_type": "r760", "count": 21}, "count"),
        ({"server_name": SERVER}, "server_name"),
    ],
)
async def test_a_node_the_workflow_would_refuse_is_refused_before_it_is_sent(
    api: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflows: FakeMceWorkflows,
    body: dict[str, object],
    says: str,
) -> None:
    asked = {"server_names": [SERVER], "root_device": "/dev/sda", **body}
    refused = await api.post(NODES, json=asked, headers=auth(support.ALICE))
    problem(refused, 422, "VALIDATION_ERROR")
    assert says in refused.text
    assert workflows.nodes == []


async def test_a_pick_starts_a_run_each_and_shows_its_pool_until_it_has_a_server(
    api: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflows: FakeMceWorkflows,
    frozen_time: Clock,
) -> None:
    alice = auth(support.ALICE)
    offered = (await api.get(CANDIDATES, headers=alice)).json()["servers"]
    free = [s["name"] for s in offered if s["server_type"] == "r760" and s["reason"] is None]
    body = {"server_type": "r760", "count": len(free), "root_device": "/dev/sda"}
    started = await api.post(NODES, json=body, headers=alice)
    assert started.status_code == 202, started.text
    assert started.json()["started"] == len(free)
    assert [r["slot"] for r in started.json()["runs"]] == list(range(1, len(free) + 1))
    assert workflows.nodes[0].servers == ServerPick("r760", None, len(free))
    runs = (await api.get(RUNS, headers=alice)).json()["runs"]
    assert {(r["mce"], r["pool"], r["server_name"]) for r in runs} == {(SITE1_A, "r760-mtl", None)}
    frozen_time.now += timedelta(seconds=7)
    runs = (await api.get(RUNS, headers=alice)).json()["runs"]
    assert sorted(r["server_name"] for r in runs) == sorted(free), "each run its own server"
    none_left = await api.post(NODES, json={**body, "count": 1}, headers=alice)
    problem(none_left, 422, "VALIDATION_ERROR")
    assert "r760-mtl: 0 free at site1" in none_left.text


async def test_a_node_may_ask_for_the_other_bond_mode(
    api: httpx.AsyncClient, auth: Auth, support: Any, workflows: FakeMceWorkflows
) -> None:
    body = {"server_names": [SERVER], "root_device": "/dev/sda", "bond_mode": "active-backup"}
    started = await api.post(NODES, json=body, headers=auth(support.ALICE))
    assert started.status_code == 202, started.text
    assert workflows.nodes[0].bond_mode is BondMode.ACTIVE_BACKUP


async def test_a_node_needs_its_disk_named_and_an_mce_of_day1(
    api: httpx.AsyncClient, auth: Auth, support: Any, workflows: FakeMceWorkflows
) -> None:
    alice = auth(support.ALICE)
    without = await api.post(NODES, json={"server_names": [SERVER]}, headers=alice)
    problem(without, 422, "VALIDATION_ERROR")
    body = {"server_names": [SERVER], "root_device": "/dev/sda"}
    unknown = await api.post(f"/api/day1/mces/{NEW}/nodes", json=body, headers=alice)
    problem(unknown, 404, "NOT_FOUND")
    assert workflows.nodes == []


# ── The runs ─────────────────────────────────────────────────────────────────


async def test_an_unanswered_start_is_ambiguous_and_logged_with_who_asked(
    api: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    workflows: FakeMceWorkflows,
    caplog: pytest.LogCaptureFixture,
) -> None:
    alice = auth(support.ALICE)
    workflows.fail_start = AmbiguousStartError("no answer: it may have started")
    node = {"server_names": [SERVER], "root_device": "/dev/sda"}
    problem(await api.post(CREATE, json={"name": NEW}, headers=alice), 504, "AMBIGUOUS_WRITE")
    problem(await api.post(NODES, json=node, headers=alice), 504, "AMBIGUOUS_WRITE")
    events = [r.event for r in caplog.records if hasattr(r, "event") and r.levelname == "WARNING"]
    assert events == ["mce_create_unconfirmed", "mce_nodes_add_unconfirmed"]


class ManyRuns(FakeMceWorkflows):
    """Seeded lists, and a record of the ids read; one list may be unreadable."""

    def __init__(self, creates: list[ListedRun], nodes: list[ListedRun]) -> None:
        super().__init__()
        self.lists = {RunKind.CREATE: creates, RunKind.ADD_NODE: nodes}
        self.unreadable: RunKind | None = None
        self.read: list[str] = []

    async def runs(self, kind: RunKind) -> list[ListedRun]:
        if kind is self.unreadable:
            raise WorkflowsUnavailableError(f"the orchestrator answered 500 listing {kind}")
        return self.lists[kind]

    async def run(self, workflow_id: str) -> MceRun | None:
        self.read.append(workflow_id)
        return MceRun(workflow_id, "failed", phase="joining", error="lost")


async def test_the_runs_of_both_are_one_list_and_only_the_newest_are_read(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    alice = auth(support.ALICE)
    start = datetime(2026, 11, 13, tzinfo=UTC)

    def listed(workflow_id: str, minute: float) -> ListedRun:
        return ListedRun(workflow_id, "failed", started_at=start + timedelta(minutes=minute))

    node = f"add-server-to-upi-{SITE1_A}_{SERVER}"
    runs = ManyRuns(
        creates=[listed(f"create-upi-cluster-m{n}", n) for n in range(60, 0, -1)],
        nodes=[listed(node, 100), listed(node, 59.5)],
    )
    async for client in serve(support, gitlab, clock, mces=runs, **URLS, **BOTH):
        found = (await client.get(RUNS, headers=alice)).json()["runs"]
        assert len(found) == 50
        assert [r["workflow_id"] for r in found[:4]] == [
            node,
            "create-upi-cluster-m60",
            node,
            "create-upi-cluster-m59",
        ]
        assert len(runs.read) == len(set(runs.read)) == 20
        repeated = [r for r in found if r["workflow_id"] == node]
        assert [r["phase"] for r in repeated] == ["joining", None], "a read is the newest run's"
        assert {(r["mce"], r["server_name"]) for r in repeated} == {(SITE1_A, SERVER)}


async def test_every_run_still_going_is_read_however_many_there_are(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    """A pick's server is only in its run: unread, the page could not name it."""
    start = datetime(2026, 11, 13, tzinfo=UTC)
    slots = [f"add-server-to-upi-{SITE1_A}_r760-mtl_{n}" for n in range(1, 31)]
    going = [
        ListedRun(slot, "running", started_at=start + timedelta(minutes=n))
        for n, slot in enumerate(slots)
    ]
    runs = ManyRuns(creates=[], nodes=going)
    async for client in serve(support, gitlab, clock, mces=runs, **URLS, **BOTH):
        assert (await client.get(RUNS, headers=auth(support.ALICE))).status_code == 200
        assert sorted(runs.read) == sorted(slots)


@pytest.mark.parametrize("kind", list(RunKind))
async def test_one_list_that_cannot_be_read_fails_the_read_never_looks_like_no_runs(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth, kind: RunKind
) -> None:
    runs = ManyRuns([], [])
    runs.unreadable = kind
    async for client in serve(support, gitlab, clock, mces=runs, **URLS, **BOTH):
        answer = await client.get(RUNS, headers=auth(support.ALICE))
        problem(answer, 502, "DEPENDENCY_UNAVAILABLE")
