"""Live status routes: 501 when off, the legacy shapes, errors in the body, the SSE stream."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from starlette.types import Message

from wingman_core.domain.git import FileChange, RepoPath
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FakeHubApi

Auth = Callable[[User], dict[str, str]]
MCE = "ocp4-prod-mce-site1-a"
HERZI = "ocp4-prod-herzi-site1"

STATUS_ROUTES: list[tuple[str, str, dict[str, Any] | None]] = [
    ("GET", f"/api/day1/clusters/{HERZI}/status?mce={MCE}", None),
    ("GET", f"/api/day1/clusters/{HERZI}/status/stream?mce={MCE}", None),
    ("POST", "/api/day1/clusters/bulk-status", {"clusters": [{"name": HERZI, "mce": MCE}]}),
    ("GET", f"/api/day1/mces/{MCE}/infraenvs", None),
]
"""Every route that needs live status. ``/node-types`` answers without it since 3.73.0, from
the day1 repo (ADR-0072's 2026-12-02 amendment, ``test_node_types_api.py``)."""


@pytest.fixture
def disabled(support: Any, gitlab: Any, identity: Any, clock: Any) -> FastAPI:
    return support.build_app(
        gitlab=gitlab, hub=None, identity=identity, day2=FakeDay2Addons(), clock=clock
    )


@pytest.mark.parametrize(("method", "path", "body"), STATUS_ROUTES)
async def test_every_status_route_is_501_when_status_is_off(
    disabled: FastAPI,
    auth: Auth,
    support: Any,
    method: str,
    path: str,
    body: dict[str, Any] | None,
) -> None:
    transport = httpx.ASGITransport(app=disabled)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        response = await client.request(method, path, json=body, headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (501, "FEATURE_DISABLED")
    assert response.headers["content-type"] == "application/problem+json"


async def test_status_has_the_legacy_shape_and_names_the_hosted_cluster(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    response = await client.get(
        f"/api/day1/clusters/{HERZI}/status", params={"mce": MCE}, headers=auth(support.VIEWER)
    )
    assert response.json() == {
        "cluster_name": HERZI,
        "hosted_cluster": "ocp4-prod-herzi-site1",
        "namespace": "hcp-prod-herzi-site1",
        "hc_phase": None,
        "ocp_version": "4.16.27",
        "hc_problems": [],
        "node_pools": [
            {
                "name": "prod-herzi-site1-dell",
                "ready_replicas": 2,
                "desired_replicas": 2,
                "problems": [],
                "updating": None,
            }
        ],
        "error": None,
    }


async def test_status_without_the_mce_reads_the_clusters_folder_in_the_tree(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    for user in (support.ALICE, support.VIEWER):
        response = await client.get(f"/api/day1/clusters/{HERZI}/status", headers=auth(user))
        assert (response.status_code, response.json()["ocp_version"]) == (200, "4.16.27")


async def test_an_unreachable_hub_is_an_error_in_a_200(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    app = support.build_app(
        gitlab=gitlab,
        hub=FakeHubApi(unavailable=[MCE]),
        identity=identity,
        day2=FakeDay2Addons(),
        clock=clock,
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://day1.test"
    ) as client:
        response = await client.get(
            f"/api/day1/clusters/{HERZI}/status", params={"mce": MCE}, headers=auth(support.ALICE)
        )
        shown = await client.get(
            f"/api/day1/clusters/{HERZI}/status", params={"mce": MCE}, headers=auth(support.VIEWER)
        )
    assert response.status_code == 200
    assert response.json()["error"].startswith("HubUnavailable:")
    # A viewer reads that it failed, never the hub's words (ADR-0068)
    assert shown.json()["error"] == "the cluster's live status could not be read"


async def test_bulk_status_has_an_entry_for_every_cluster(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = {"clusters": [{"name": HERZI, "mce": MCE}, {"name": "ocp4-prod-hawk-site1", "mce": MCE}]}
    statuses = (
        await client.post("/api/day1/clusters/bulk-status", json=body, headers=auth(support.ALICE))
    ).json()
    assert set(statuses) == {HERZI, "ocp4-prod-hawk-site1"}
    assert statuses[HERZI]["error"] is None
    assert statuses["ocp4-prod-hawk-site1"]["error"].startswith("HubObjectNotFound:")


async def test_bulk_status_lists_the_tree_once_and_reads_no_history(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    gitlab: InMemoryGitLab,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Each cluster listed the whole day1 tree again and looked up its file's
    # history, so the cost grew with the square of the clusters (ADR-0041's
    # 2026-12-19 amendment). On a new pod (cold caches), 40 clusters:
    names = [f"ocp4-prod-bulk{i:02d}-site1" for i in range(40)]
    folder = f"sites/site1/mces/{MCE}/hostedClusters"
    changes = [
        FileChange.create(RepoPath(f"{folder}/{name}.yaml"), f"vlanId: {i}\n")
        for i, name in enumerate(names)
    ]
    pid = await support.project_id(gitlab, support.DAY1)
    await gitlab.commit(pid, branch="main", message="forty clusters", changes=changes)
    reads = support.count_reads(monkeypatch, gitlab)
    route = "/api/day1/clusters/bulk-status"

    named = {"clusters": [{"name": name, "mce": MCE} for name in names]}
    answer = await client.post(route, json=named, headers=auth(support.ALICE))
    assert (len(answer.json()), reads["tree"], reads["history"]) == (40, 1, 0)

    reads.clear()
    unnamed = {"clusters": [{"name": name} for name in names]}
    answer = await client.post(route, json=unnamed, headers=auth(support.VIEWER))
    # A viewer's answer lists it once more, for the names it hides
    assert (len(answer.json()), reads["tree"], reads["history"]) == (40, 2, 0)


async def test_many_open_pages_share_one_read_of_the_hub(
    client: httpx.AsyncClient, auth: Auth, support: Any, hub: FakeHubApi
) -> None:
    calls: list[str] = []
    hosted_cluster = hub.hosted_cluster

    async def counting(*args: Any, **kwargs: Any) -> Any:
        calls.append("hosted_cluster")
        return await hosted_cluster(*args, **kwargs)

    hub.hosted_cluster = counting  # ty: ignore[invalid-assignment]
    body = {"clusters": [{"name": HERZI, "mce": MCE}]}
    pages = await asyncio.gather(
        *(
            client.post("/api/day1/clusters/bulk-status", json=body, headers=auth(support.VIEWER))
            for _ in range(5)
        )
    )
    assert all(p.json()[HERZI]["error"] is None for p in pages)
    assert calls == ["hosted_cluster"], "five people, one read of the MCE (ADR-0041)"


async def test_infraenvs_list_and_an_unconfigured_mce(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    headers = auth(support.ALICE)
    listed = await client.get(f"/api/day1/mces/{MCE}/infraenvs", headers=headers)
    assert listed.json() == ["dell-r660-site1-128c-1024gb-5tb"]
    unconfigured = await client.get(
        "/api/day1/mces/ocp4-prod-mce-site9-a/infraenvs", headers=headers
    )
    assert (unconfigured.status_code, unconfigured.json()["code"]) == (422, "VALIDATION_ERROR")


async def test_node_types_group_an_mces_infra_envs_by_zone(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    labels = {"r760-mtl-az2": {"topology.kubernetes.io/zone": "az2"}}
    names = ["r760-mtl-az2", "r760-mtl-az1", "dell-r660-site1-128c-1024gb-5tb"]
    hub = FakeHubApi(infra_envs={MCE: {"inventory": names}}, agent_labels={MCE: labels})
    app = support.build_app(
        gitlab=gitlab, hub=hub, identity=identity, day2=FakeDay2Addons(), clock=clock
    )
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        listed = await client.get(f"/api/day1/mces/{MCE}/node-types", headers=auth(support.ALICE))
        viewer = await client.get(f"/api/day1/mces/{MCE}/node-types", headers=auth(support.VIEWER))
    legacy = "dell-r660-site1-128c-1024gb-5tb"
    assert listed.json() == [
        {
            "name": legacy,
            "zones": [
                {"zone": None, "infra_env": legacy, "confirmed": True, "agents": None, "spares": 0}
            ],
            "source": "hub",
            "zone_label": False,
            "unzoned_agents": None,
        },
        {
            "name": "r760-mtl",
            "zones": [
                {
                    "zone": "az1",
                    "infra_env": "r760-mtl-az1",
                    "confirmed": True,
                    "agents": None,
                    "spares": 0,
                },
                {
                    "zone": "az2",
                    "infra_env": "r760-mtl-az2",
                    "confirmed": True,
                    "agents": None,
                    "spares": 0,
                },
            ],
            "source": "hub",
            "zone_label": False,
            "unzoned_agents": None,
        },
    ], "the hub's InfraEnvs alone, every zone seen there: nothing inferred is added"
    assert viewer.status_code == 403, "an MCE's node types are an admin's read (ADR-0067)"


async def first_event(app: FastAPI, path: str, query: str, headers: dict[str, str]) -> str:
    """Drive the ASGI app directly and return the first SSE event, then disconnect.

    httpx's ASGITransport waits for the whole body, which an event stream never ends.
    """
    disconnect = asyncio.Event()
    chunks: list[bytes] = []
    started: dict[str, Any] = {}
    requested = False

    async def receive() -> Message:
        nonlocal requested
        if not requested:
            requested = True
            return {"type": "http.request", "body": b"", "more_body": False}
        await disconnect.wait()
        return {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        if message["type"] == "http.response.start":
            started.update(message)
        elif message["type"] == "http.response.body" and message.get("body"):
            chunks.append(message["body"])
            disconnect.set()

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": query.encode(),
        "root_path": "",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": ("127.0.0.1", 1),
        "server": ("day1.test", 80),
    }
    async with asyncio.timeout(5):
        await app(scope, receive, send)
    assert started["status"] == 200
    assert (b"content-type", b"text/event-stream; charset=utf-8") in started["headers"]
    return chunks[0].decode()


async def test_the_status_stream_sends_the_status_as_an_event(
    app: FastAPI, auth: Auth, support: Any
) -> None:
    event = await first_event(
        app, f"/api/day1/clusters/{HERZI}/status/stream", f"mce={MCE}", auth(support.VIEWER)
    )
    assert event.startswith("data: ")
    assert event.endswith("\n\n")
    assert json.loads(event.removeprefix("data: "))["hosted_cluster"] == "ocp4-prod-herzi-site1"


async def test_the_status_stream_of_a_cluster_not_on_the_hub_reports_the_error(
    app: FastAPI, auth: Auth, support: Any
) -> None:
    # Not merged yet: the HostedCluster name is derived from the file name, and the
    # hub's 404 arrives as an event with ``error`` set, not as a broken stream. Only an
    # admin names its MCE: a viewer's cluster is found in the tree (ADR-0068).
    event = await first_event(
        app,
        "/api/day1/clusters/ocp4-prod-new-site1/status/stream",
        f"mce={MCE}",
        auth(support.ALICE),
    )
    body = json.loads(event.removeprefix("data: "))
    assert body["hosted_cluster"] == "ocp4-prod-new-site1"
    assert body["error"].startswith("HubObjectNotFound:")


async def test_a_viewers_stream_is_found_by_name_and_says_no_more_than_that_it_failed(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    app = support.build_app(
        gitlab=gitlab,
        hub=FakeHubApi(unavailable=[MCE]),
        identity=identity,
        day2=FakeDay2Addons(),
        clock=clock,
    )
    # No mce, and a wrong one: a viewer's cluster is the tree's (ADR-0068)
    for query in ("", "mce=ocp4-prod-mce-site1-z"):
        event = await first_event(
            app, f"/api/day1/clusters/{HERZI}/status/stream", query, auth(support.VIEWER)
        )
        body = json.loads(event.removeprefix("data: "))
        assert body["error"] == "the cluster's live status could not be read"
        assert MCE not in event
