"""``GET /clusters/{name}/kv-vms``, as docs/notes/2026-12-04-kv-cluster-vms-api.md fixes it."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from dataclasses import replace
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.domain.servers import MANAGER_SERVERS_LIMIT
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.integrations.server_scan.infrastructure.fake import (
    FakeServerInventory,
    default_vms_file,
    load_vms,
)

Auth = Callable[[User], dict[str, str]]
SITE = "site1"
SEED = "ocp4-prod-seed-site1-az1-a"
PROD = "ocp4-prod-mce-site1-a"
PREP = "ocp4-prep-mce-site1-a"
KV_A = "ocp4-prod-kv-site1-az1-a"
KV_B = "ocp4-prod-kv-site1-az1-b"
ID_A = f"mgr_kubevirt_{KV_A}"
BARE_A = "mgr_kubevirt_prod-kv-site1-az1-a"
ID_B = "mgr_kubevirt_ocp4-prod-kv-site1-az1-b"
BARE_B = "mgr_kubevirt_prod-kv-site1-az1-b"
SERVER_SCAN_UI = "https://server-scan.example.test"
TOP = {"cluster", "hosted_cluster", "manager_ids", "matched", "limit", "truncated", "counts", "vms"}
VM = {
    "id",
    "name",
    "url",
    "place",
    "state",
    "cluster",
    "cluster_ref",
    "mce",
    "size",
    "health",
    "maintenance",
    "stale",
    "reachable",
    "contested",
    "contested_with",
    "node",
    "last_seen_at",
}


def path(name: str) -> str:
    return f"/api/day1/clusters/{name}/kv-vms"


@pytest.fixture
def inventory() -> FakeServerInventory:
    return FakeServerInventory(vms=load_vms(default_vms_file()))


def app_of(
    support: Any, gitlab: InMemoryGitLab, clock: Any, inventory: FakeServerInventory | None
) -> FastAPI:
    scan = {"SERVER_SCAN_URL": "http://server-scan-api.inventory.svc:8000"} if inventory else {}
    return support.build_app(
        gitlab=gitlab,
        hub=None,
        identity=None,
        day2=FakeDay2Addons(),
        clock=clock,
        inventory=inventory,
        SERVER_SCAN_UI_URL=SERVER_SCAN_UI,
        **scan,
    )


async def serve(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


@pytest.fixture
async def scan(
    support: Any, gitlab: InMemoryGitLab, clock: Any, inventory: FakeServerInventory
) -> AsyncIterator[httpx.AsyncClient]:
    async for client in serve(app_of(support, gitlab, clock, inventory)):
        yield client


def by_name(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {vm["name"]: vm for vm in body["vms"]}


async def test_a_kv_cluster_s_vms_are_where_server_scan_places_them(
    scan: httpx.AsyncClient, auth: Auth, support: Any, inventory: FakeServerInventory
) -> None:
    response = await scan.get(path(KV_A), headers=auth(support.ALICE))
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == TOP
    assert (body["cluster"], body["hosted_cluster"]) == (KV_A, KV_A)
    assert body["manager_ids"] == [ID_A, BARE_A]
    assert body["matched"] == [ID_A]
    assert (body["limit"], body["truncated"]) == (MANAGER_SERVERS_LIMIT, False)
    assert sorted(inventory.manager_reads) == sorted([ID_A, BARE_A])
    counts = body["counts"]
    assert {k: counts[k] for k in ("total", "in_clusters", "spares", "not_installed")} == {
        "total": 14,
        "in_clusters": 10,
        "spares": 3,
        "not_installed": 1,
    }
    assert (counts["clusters"], counts["mces"]) == (4, 2)
    assert counts["by_mce"] == [
        {"mce": PREP, "in_clusters": 2, "spares": 1, "clusters": 1},
        {"mce": PROD, "in_clusters": 8, "spares": 2, "clusters": 3},
    ]
    assert {"cluster": "ocp4-prod-heron-site1", "mce": PROD, "vms": 4} in counts["by_cluster"]
    vms = by_name(body)
    heron = vms["ocp-c200-kv32-site1-a7k2m9qd"]
    assert set(heron) == VM
    assert heron == heron | {
        "id": "srv_00000000000000000000000000009a01",
        "url": f"{SERVER_SCAN_UI}/servers/srv_00000000000000000000000000009a01",
        "place": "in_cluster",
        "state": "INSTALLED",
        "cluster": "ocp4-prod-heron-site1",
        "cluster_ref": {"name": "ocp4-prod-heron-site1", "site": SITE, "mce": PROD},
        "mce": PROD,
        "size": {"flavor": "c200", "size": "kv32", "cpus": 32, "memory_gib": 240.0},
        "health": "HEALTHY",
        "node": "ocp-dell-r760-site1-64c-512gb-dlfake0901",
        "last_seen_at": "2026-12-04T06:00:02+00:00",
    }
    assert vms["ocp-c200-kv16-site1-f8h2k4np"]["maintenance"] is True
    assert vms["ocp-c200-kv32-site1-c9p4r7tz"]["health"] == "WARNING"
    swift = vms["ocp-c200-kv32-site1-q6s9v4ef"]
    assert (swift["cluster"], swift["cluster_ref"]) == ("ocp4-prod-swift-site1", None)
    spare = vms["ocp-c200-kv8-site1-n8q2s6ab"]
    assert (spare["place"], spare["mce"], spare["cluster"]) == ("spare", PREP, None)
    stopped = vms["ocp-c200-kv32-site1-p3r7t1cd"]
    assert (stopped["place"], stopped["mce"], stopped["node"]) == ("not_installed", None, None)
    places = [vm["place"] for vm in body["vms"]]
    assert places == sorted(places, key=["in_cluster", "spare", "not_installed"].index)


async def test_a_collector_named_by_the_bare_cluster_name_is_found_and_said(
    scan: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = (await scan.get(path(KV_B), headers=auth(support.ALICE))).json()
    assert body["manager_ids"] == [ID_B, BARE_B]
    assert body["matched"] == [BARE_B]
    vms = by_name(body)
    karniol = vms["ocp-c200-kv32-site1-r9t3w7gh"]
    assert karniol["cluster"] == "prod-karniol-site1"
    assert karniol["cluster_ref"] == {"name": "ocp4-prod-karniol-site1", "site": SITE, "mce": PROD}
    assert karniol["node"] is None
    contested = vms["ocp-c200-kv32-site1-s2v6x1jk"]
    assert (contested["contested"], contested["contested_with"]) == (True, "ocp4-prod-hawk-site1")
    assert vms["ocp-c200-kv32-site1-t5w9y4lm"]["stale"] is True
    assert body["counts"]["not_installed"] == 2


async def test_a_kv_cluster_whose_collector_lists_nothing_has_no_vms_and_no_match(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    async for client in serve(app_of(support, gitlab, clock, FakeServerInventory())):
        response = await client.get(
            f"{path(KV_A)}?site={SITE}&mce={SEED}", headers=auth(support.ALICE)
        )
        body = response.json()
        assert (response.status_code, body["vms"], body["matched"]) == (200, [], [])
        assert body["counts"]["total"] == 0


async def test_past_the_limit_the_answer_says_it_was_truncated(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    (one, *_) = load_vms(default_vms_file())
    many = [replace(one, id=f"srv_{n:032x}") for n in range(MANAGER_SERVERS_LIMIT + 1)]
    async for client in serve(app_of(support, gitlab, clock, FakeServerInventory(vms=many))):
        body = (await client.get(path(KV_A), headers=auth(support.ALICE))).json()
        assert (body["truncated"], len(body["vms"])) == (True, MANAGER_SERVERS_LIMIT)


async def test_a_viewer_is_refused_before_anything_is_read_the_same_for_every_name(
    scan: httpx.AsyncClient, auth: Auth, support: Any, inventory: FakeServerInventory
) -> None:
    answers = set()
    for name in (KV_A, "ocp4-prod-heron-site1", "ocp4-prod-nowhere-site1"):
        response = await scan.get(path(name), headers=auth(support.VIEWER))
        body = response.json()
        assert (response.status_code, body["code"]) == (403, "FORBIDDEN")
        answers.add((body["title"], body["detail"]))
    assert len(answers) == 1
    assert inventory.manager_reads == []


async def test_a_tenant_s_cluster_runs_no_vms_and_server_scan_is_not_asked(
    scan: httpx.AsyncClient, auth: Auth, support: Any, inventory: FakeServerInventory
) -> None:
    response = await scan.get(path("ocp4-prod-heron-site1"), headers=auth(support.ALICE))
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "VALIDATION_ERROR"
    assert "not a KV cluster" in body["detail"]
    assert inventory.manager_reads == []


async def test_a_missing_cluster_is_404(scan: httpx.AsyncClient, auth: Auth, support: Any) -> None:
    response = await scan.get(path("ocp4-prod-nowhere-site1"), headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (404, "NOT_FOUND")


async def test_without_server_scan_the_vms_are_not_available_here(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    async for client in serve(app_of(support, gitlab, clock, None)):
        response = await client.get(path(KV_A), headers=auth(support.ALICE))
        assert response.status_code == 501
        body = response.json()
        assert body["code"] == "FEATURE_DISABLED"
        assert "SERVER_SCAN_URL" in body["detail"]


async def test_server_scan_down_is_a_dependency_problem_never_an_empty_list(
    scan: httpx.AsyncClient, auth: Auth, support: Any, inventory: FakeServerInventory
) -> None:
    inventory.unavailable = True
    response = await scan.get(path(KV_A), headers=auth(support.ALICE))
    assert (response.status_code, response.json()["code"]) == (502, "DEPENDENCY_UNAVAILABLE")
