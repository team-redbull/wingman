"""HttpMceWorkflows against the orchestrator's answers (MockTransport), ADR-0082.

A start is a write: sent once and never retried (ADR-0006). The saved
OpenAPI is held to what day1 sends.
"""

from __future__ import annotations

import contextlib
import json
from collections.abc import Awaitable, Callable
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from prometheus_client import CollectorRegistry

from wingman_core.infrastructure.cache import TtlCache
from wingman_core.observability.metrics import WingmanMetrics
from wingman_day1.domain.add_server import MAX_SERVERS
from wingman_day1.domain.errors import (
    AlreadyInUseError,
    AmbiguousStartError,
    InvalidInputError,
    MceWorkflowAlreadyRunningError,
    MceWorkflowRefusedError,
    WorkflowRefusedError,
    WorkflowsUnavailableError,
)
from wingman_day1.domain.mce_workflows import (
    AddNodesRequest,
    BondMode,
    CreateMceRequest,
    RunKind,
    ServerPick,
)
from wingman_day1.domain.new_mce import MAX_VALUES_BYTES
from wingman_day1.infrastructure.workflows.cached import CachedMceWorkflows
from wingman_day1.infrastructure.workflows.mce import (
    ADD_NODE_PATH,
    CREATE_PATH,
    HttpMceWorkflows,
    add_node_params,
    create_body,
)

MCE = "ocp4-prod-mce-site1-d"
SERVER = "ocp-r760-mtl-site1-DLFAKE0801"
DISK = "/dev/disk/by-path/pci-0000:3b:00.0-scsi-0:2:0:0"
CREATE_ID = f"create-upi-cluster-{MCE}"
NODE_ID = f"add-server-to-upi-{MCE}_{SERVER.lower()}"
CREATE = CreateMceRequest(MCE, "site1", "mastertag: 4.20.24-x86_64\n", "alice")
NODE = AddNodesRequest(MCE, (SERVER,), DISK, BondMode.LACP, "alice")
PICK = replace(NODE, servers=ServerPick("r760", "az1", 2))
OPENAPI = (
    Path(__file__).resolve().parents[6] / "docs/ecosystem/notes/workflows-orchestrator-openapi.json"
)

Handler = Callable[[httpx.Request], httpx.Response]
Starter = Callable[[HttpMceWorkflows], Awaitable[object]]


def make(
    handler: Handler, *, metrics: WingmanMetrics | None = None
) -> tuple[HttpMceWorkflows, list[httpx.Request]]:
    requests: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return handler(request)

    workflows = HttpMceWorkflows(
        base_url="http://workflows-orchestrator-api.redbull-workflows.svc:8080/",
        timeout_seconds=2.0,
        metrics=metrics,
        transport=httpx.MockTransport(record),
        timer=iter(range(1000)).__next__,
    )
    return workflows, requests


def answer(status: int, body: object) -> Handler:
    return lambda _request: httpx.Response(status, json=body)


def raises(error: Exception) -> Handler:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise error

    return handler


async def create(workflows: HttpMceWorkflows) -> object:
    return await workflows.create(CREATE)


async def add_node(workflows: HttpMceWorkflows) -> object:
    return await workflows.add_nodes(NODE)


async def pick(workflows: HttpMceWorkflows) -> object:
    return await workflows.add_nodes(PICK)


STARTS = pytest.mark.parametrize("start", [create, add_node, pick])

# ── Start ────────────────────────────────────────────────────────────────────


async def test_a_create_is_one_json_body_with_no_install_config() -> None:
    workflows, requests = make(answer(202, {"workflow_id": CREATE_ID, "run_id": "r1"}))
    assert await workflows.create(CREATE) == CREATE_ID
    [request] = requests
    assert (request.method, request.url.path) == ("POST", CREATE_PATH)
    assert request.url.query == b""
    assert json.loads(request.content) == {
        "cluster": MCE,
        "site": "site1",
        "kind": "mce",
        "mce_values": "mastertag: 4.20.24-x86_64\n",
        "requested_by": "alice",
    }


def test_a_create_without_values_sends_none() -> None:
    assert "mce_values" not in create_body(CreateMceRequest(MCE, "site1", None, "alice"))


async def test_a_node_is_query_parameters_each_once_and_no_body() -> None:
    workflows, requests = make(answer(202, {"workflow_id": NODE_ID, "run_id": "r1"}))
    start = await workflows.add_nodes(NODE)
    assert (start.started, start.workflow_ids) == (1, (NODE_ID,))
    [request] = requests
    assert (request.method, request.url.path) == ("POST", ADD_NODE_PATH)
    assert request.content == b""
    assert request.url.params.multi_items() == [
        ("cluster", MCE),
        ("server_names", SERVER),
        ("root_device", DISK),
        ("bond_mode", "802.3ad"),
        ("requested_by", "alice"),
    ]


async def test_several_nodes_repeat_server_names_and_are_answered_per_run() -> None:
    report = {
        "started": 1,
        "already_running": 1,
        "failed": 0,
        "results": [
            {"slot": None, "server_name": SERVER, "workflow_id": NODE_ID,
             "status": "started", "run_id": "r1", "error": None},
            {"slot": None, "server_name": "other", "workflow_id": "w2",
             "status": "already_running", "run_id": None, "error": None},
        ],
    }  # fmt: skip
    workflows, requests = make(answer(202, report))
    start = await workflows.add_nodes(replace(NODE, servers=(SERVER, "other")))
    assert requests[0].url.params.get_list("server_names") == [SERVER, "other"]
    assert (start.started, start.already_running, start.failed) == (1, 1, 0)
    assert [(r.server_name, r.status) for r in start.runs] == [
        (SERVER, "started"),
        ("other", "already_running"),
    ]


@pytest.mark.parametrize("zone", ["az1", None])
async def test_a_pick_sends_its_type_as_the_workflows_flavor(zone: str | None) -> None:
    report = {"started": 1, "already_running": 0, "failed": 0,
              "results": [{"slot": 3, "workflow_id": "w3", "status": "started"}]}  # fmt: skip
    workflows, requests = make(answer(202, report))
    start = await workflows.add_nodes(replace(NODE, servers=ServerPick("r760", zone, 1)))
    sent = dict(requests[0].url.params.multi_items())
    asked = {"flavor": "r760", "count": "1"} | ({"zone": zone} if zone else {})
    assert {k: v for k, v in sent.items() if k in {"flavor", "zone", "count"}} == asked
    assert "server_names" not in sent
    assert [(r.slot, r.server_name) for r in start.runs] == [(3, None)]


def test_the_bond_mode_asked_for_is_the_one_sent() -> None:
    node = replace(NODE, bond_mode=BondMode.ACTIVE_BACKUP)
    assert add_node_params(node)["bond_mode"] == "active-backup"


@STARTS
@pytest.mark.parametrize(
    ("status", "body", "error"),
    [
        (409, {"detail": "already running"}, MceWorkflowAlreadyRunningError),
        (422, {"detail": [{"loc": ["body", "cluster"], "msg": "bad"}]}, MceWorkflowRefusedError),
        (400, {"detail": "bad"}, WorkflowRefusedError),
        (404, {"detail": "no such cluster"}, WorkflowRefusedError),
        (502, {"detail": "Temporal refused"}, WorkflowsUnavailableError),
        (504, {}, AmbiguousStartError),
        (202, {"run_id": "r1"}, AmbiguousStartError),
    ],
)
async def test_the_orchestrators_refusals(
    start: Starter, status: int, body: object, error: type[Exception]
) -> None:
    workflows, requests = make(answer(status, body))
    with pytest.raises(error):
        await start(workflows)
    assert len(requests) == 1, "never retried"


@STARTS
async def test_an_orchestrator_without_the_workflow_says_so_and_nothing_was_started(
    start: Starter,
) -> None:
    workflows, _ = make(answer(404, {"detail": "Not Found"}))
    with pytest.raises(WorkflowsUnavailableError) as caught:
        await start(workflows)
    assert not isinstance(caught.value, WorkflowRefusedError)
    assert "has no " in str(caught.value) and "nothing was started" in str(caught.value)


@STARTS
async def test_not_sent_is_nothing_started_and_unanswered_is_ambiguous(start: Starter) -> None:
    workflows, _ = make(raises(httpx.ConnectError("refused")))
    with pytest.raises(WorkflowsUnavailableError, match="nothing was started"):
        await start(workflows)
    workflows, requests = make(raises(httpx.ReadTimeout("slow")))
    with pytest.raises(AmbiguousStartError, match="may have started"):
        await start(workflows)
    assert len(requests) == 1


async def test_a_refusal_carries_the_orchestrators_findings_and_the_api_reads_both_as_its_own() -> (
    None
):
    """A 409 is the API's ALREADY_EXISTS and a 422 its VALIDATION_ERROR, by their base types."""
    body = {"detail": [{"loc": ["body", "cluster"], "msg": "Value error, not an MCE"}]}
    workflows, _ = make(answer(422, body))
    with pytest.raises(InvalidInputError) as refused:
        await workflows.create(CREATE)
    assert refused.value.problems == ("cluster: Value error, not an MCE",)
    workflows, _ = make(answer(409, {"detail": f"{CREATE_ID} is running"}))
    with pytest.raises(AlreadyInUseError, match=f"{CREATE_ID} is running"):
        await workflows.create(CREATE)


# ── Reads ────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("kind", "workflow_type"),
    [
        (RunKind.CREATE, "CreateUpiClusterWorkflow"),
        (RunKind.ADD_NODE, "AddServerToUpiWorkflow"),
    ],
)
async def test_each_run_list_is_filtered_by_its_class(kind: RunKind, workflow_type: str) -> None:
    body = [
        {
            "workflow_id": CREATE_ID,
            "workflow_type": workflow_type,
            "status": "RUNNING",
            "start_time": "2026-12-27T12:00:00Z",
        }
    ]
    workflows, requests = make(answer(200, body))
    [run] = await workflows.runs(kind)
    assert requests[0].url.params["workflow_type"] == workflow_type
    assert (run.workflow_id, run.status, run.closed_at) == (CREATE_ID, "running", None)
    assert run.started_at == datetime(2026, 12, 27, 12, 0, tzinfo=UTC)


async def test_a_creates_merge_request_is_read_while_it_waits_and_from_its_result() -> None:
    url = "https://gitlab.example/gitops-day1/platform-config/-/merge_requests/7"
    waiting = {
        "workflow_id": CREATE_ID,
        "status": "RUNNING",
        "progress": {"phase": "awaiting-merge", "merge_request_url": url},
    }
    done = {
        "workflow_id": CREATE_ID,
        "status": "COMPLETED",
        "result": {"cluster": MCE, "merge_request_url": url, "requested_by": "alice"},
    }
    found = []
    for body in (waiting, done):
        workflows, _ = make(answer(200, body))
        run = await workflows.run(CREATE_ID)
        assert run is not None
        assert run.merge_request_url == url
        found.append((run.status, run.phase, run.mce, run.requested_by))
    assert found == [
        ("running", "awaiting-merge", None, None),
        ("completed", None, MCE, "alice"),
    ]


async def test_a_nodes_progress_is_read_before_its_result() -> None:
    body = {
        "workflow_id": NODE_ID,
        "status": "FAILED",
        "progress": {
            "phase": "allocating-server",
            "cluster": MCE,
            "server_name": SERVER,
            "requested_by": "alice",
        },
        "result": {"server_name": "another"},
        "error": "ServerNotAvailableError: in maintenance",
    }
    workflows, requests = make(answer(200, body))
    run = await workflows.run(NODE_ID)
    assert run is not None
    assert (run.status, run.phase, run.mce, run.server_name, run.requested_by) == (
        "failed",
        "allocating-server",
        MCE,
        SERVER,
        "alice",
    )
    assert run.error == "ServerNotAvailableError: in maintenance"
    assert requests[0].url.path == f"/workflows/runs/{NODE_ID}"


async def test_a_missing_run_is_none_and_a_failed_or_malformed_read_is_unavailable() -> None:
    workflows, _ = make(answer(404, {}))
    assert await workflows.run(CREATE_ID) is None
    for handler in (answer(500, {}), answer(200, {"not": "a list"})):
        workflows, _ = make(handler)
        with pytest.raises(WorkflowsUnavailableError):
            await workflows.runs(RunKind.CREATE)
    for body in ({"workflow_id": CREATE_ID}, ["not a run"]):
        workflows, _ = make(answer(200, body))
        with pytest.raises(WorkflowsUnavailableError, match="malformed"):
            await workflows.run(CREATE_ID)


# ── Metrics, the OpenAPI, the cache ──────────────────────────────────────────


async def test_each_start_is_counted_under_its_own_operation() -> None:
    metrics = WingmanMetrics(CollectorRegistry(), component="day1", version="t", commit="t")
    accepted = answer(202, {"workflow_id": CREATE_ID})
    for handler in (accepted, answer(409, {}), answer(422, {}), answer(504, {})):
        workflows, _ = make(handler, metrics=metrics)
        for start in (create, pick):
            with contextlib.suppress(AlreadyInUseError, InvalidInputError, AmbiguousStartError):
                await start(workflows)
    for operation in ("start_create_upi_cluster", "start_add_server_to_upi"):
        for outcome in ("ok", "conflict", "rejected", "ambiguous"):
            labels = {"dependency": "workflows", "operation": operation, "outcome": outcome}
            count = metrics.registry.get_sample_value("wingman_dependency_requests_total", labels)
            assert count == 1.0, labels


def test_the_orchestrators_openapi_takes_what_day1_sends() -> None:
    document = json.loads(OPENAPI.read_text(encoding="utf-8"))
    post = document["paths"][CREATE_PATH]["post"]
    ref = post["requestBody"]["content"]["application/json"]["schema"]["$ref"]
    body = document["components"]["schemas"][ref.rsplit("/", 1)[1]]
    assert body["additionalProperties"] is False
    assert set(create_body(CREATE)) <= set(body["properties"])
    assert set(body["required"]) <= set(create_body(CREATE))
    values = next(o for o in body["properties"]["mce_values"]["anyOf"] if o["type"] == "string")
    assert values["maxLength"] == MAX_VALUES_BYTES
    node = document["paths"][ADD_NODE_PATH]["post"]
    assert "requestBody" not in node
    params = {p["name"]: p for p in node["parameters"]}
    assert all(p["in"] == "query" for p in params.values())
    for request in (NODE, PICK):
        assert set(add_node_params(request)) <= set(params)
        assert {n for n, p in params.items() if p["required"]} <= set(add_node_params(request))
    assert params["server_names"]["schema"]["type"] == "array", "the one that may repeat"
    most = next(o for o in params["count"]["schema"]["anyOf"] if o["type"] == "integer")
    assert most["maximum"] == MAX_SERVERS
    assert params["bond_mode"]["schema"]["enum"] == [mode.value for mode in BondMode]
    for path in (CREATE_PATH, ADD_NODE_PATH):
        assert "202" in document["paths"][path]["post"]["responses"]


@pytest.mark.parametrize("start_status", [202, 504])
@STARTS
async def test_the_cache_reads_once_per_ttl_and_either_start_forgets_it(
    start: Callable[[CachedMceWorkflows], Awaitable[object]], start_status: int
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            return httpx.Response(start_status, json={"workflow_id": CREATE_ID})
        if request.url.path.endswith("/runs"):
            return httpx.Response(200, json=[])
        return httpx.Response(404, json={})

    inner, requests = make(handler)
    cached = CachedMceWorkflows(inner, TtlCache(), ttl=10)
    for _ in range(2):
        for kind in RunKind:
            assert await cached.runs(kind) == []
        assert await cached.run(CREATE_ID) is None
    assert len(requests) == 3, "each list and the run, once"
    with contextlib.suppress(AmbiguousStartError):
        await start(cached)
    await cached.runs(RunKind.ADD_NODE)
    assert [r.method for r in requests] == ["GET"] * 3 + ["POST", "GET"]
