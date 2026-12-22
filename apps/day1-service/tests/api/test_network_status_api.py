"""Another network's live status with its reasons (ADR-0081's 2026-12-22 amendment).

The app reads its MCEs, exports what it read and imports it back as
``network2``: each cluster's page there answers what the local status route
answers, the plain series say the same for Grafana, and a network whose
Wingman reads no MCE says so instead of guessing.
"""

from __future__ import annotations

import dataclasses
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from prometheus_client.parser import text_string_to_metric_families

from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.domain.status import Condition, HostedClusterObservation, NodePoolObservation
from wingman_day1.domain.visibility import UNREAD_STATUS
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FakeHubApi
from wingman_day1.infrastructure.fakes.identity import FakeIdentityProvider

MCE = "ocp4-prod-mce-site1-a"
LARK = "ocp4-prod-lark-site1"
HERZI = "ocp4-prod-herzi-site1"
KV = "ocp4-prod-kv-site1-az1-a"
NETWORK2 = "/api/day1/networks/network2"
DEGRADED = "2 of 3 etcd members are healthy"
SHORT = "4 of 5 machines are ready"


def _hub() -> FakeHubApi:
    """Herzi is degraded and one of its NodePools short; the MCE has no other cluster."""
    return FakeHubApi(
        hosted_clusters={
            MCE: [
                HostedClusterObservation(
                    name=HERZI,
                    namespace="hcp-prod-herzi-site1",
                    phase=None,
                    version="4.18.56",
                    conditions=(
                        Condition("Available", "True"),
                        Condition("Degraded", "True", "EtcdDegraded", DEGRADED),
                    ),
                )
            ]
        },
        node_pools={
            (MCE, "hcp-prod-herzi-site1"): [
                NodePoolObservation("large", 2, 2, (Condition("Ready", "True"),)),
                NodePoolObservation(
                    "small", 5, 4, (Condition("Ready", "False", "WaitingForNodes", SHORT),)
                ),
            ]
        },
    )


@dataclasses.dataclass
class World:
    app: FastAPI
    client: httpx.AsyncClient

    async def get(self, path: str, user: Any, **params: str) -> httpx.Response:
        bearer = {"Authorization": f"Bearer {self.app.state.session_tokens.issue(user)}"}
        return await self.client.get(path, params=params, headers=bearer)

    async def series(self) -> dict[str, list[dict[str, str]]]:
        page = (await self.client.get("/export/metrics")).text
        return {
            m.name.removeprefix("wingman_export_"): [dict(s.labels) for s in m.samples]
            for m in text_string_to_metric_families(page)
        }


async def _world(support: Any, hub: FakeHubApi | None, **adapters: Any) -> AsyncIterator[World]:
    app = support.importing_itself(hub=hub, **adapters)
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        imported = await app.state.day1.networks.import_one(support.OTHER_NETWORK)
        assert imported.status.ok, imported.status.error
        yield World(app, client)


@pytest.fixture
def adapters(
    gitlab: InMemoryGitLab, identity: FakeIdentityProvider, day2: FakeDay2Addons, clock: Any
) -> dict[str, Any]:
    return {"gitlab": gitlab, "identity": identity, "day2": day2, "clock": clock}


@pytest.fixture
async def world(support: Any, adapters: dict[str, Any]) -> AsyncIterator[World]:
    async for w in _world(support, _hub(), **adapters):
        yield w


@pytest.fixture
async def without_status(support: Any, adapters: dict[str, Any]) -> AsyncIterator[World]:
    async for w in _world(support, None, **adapters):
        yield w


async def test_a_clusters_status_and_reasons_are_the_ones_its_own_network_read(
    world: World, support: Any
) -> None:
    for name in (HERZI, LARK):
        local = await world.get(f"/api/day1/clusters/{name}/status", support.ALICE, mce=MCE)
        copied = await world.get(f"{NETWORK2}/clusters/{name}/status", support.ALICE, mce=MCE)
        assert copied.status_code == 200, copied.text
        assert copied.json() == local.json()
    herzi = (await world.get(f"{NETWORK2}/clusters/{HERZI}/status", support.ALICE)).json()
    assert herzi["ocp_version"] == "4.18.56"
    assert herzi["hc_problems"] == [f"Degraded=True reason=EtcdDegraded msg={DEGRADED}"]
    small = next(p for p in herzi["node_pools"] if p["name"] == "small")
    assert (small["ready_replicas"], small["desired_replicas"]) == (4, 5)
    assert small["problems"] == [f"Ready=False reason=WaitingForNodes msg={SHORT}"]


async def test_the_list_reads_every_status_at_once_and_a_viewer_only_tenants(
    world: World, support: Any
) -> None:
    admin = (await world.get(f"{NETWORK2}/clusters/bulk-status", support.ALICE)).json()
    clusters = (await world.get(f"{NETWORK2}/clusters", support.ALICE)).json()
    assert set(admin) == {c["name"] for c in clusters}
    assert KV in admin and MCE in admin[LARK]["error"]
    viewer = (await world.get(f"{NETWORK2}/clusters/bulk-status", support.VIEWER)).json()
    assert KV not in viewer
    assert viewer[HERZI] == admin[HERZI]
    assert viewer[LARK]["error"] == UNREAD_STATUS
    lark = await world.get(f"{NETWORK2}/clusters/{LARK}/status", support.VIEWER)
    assert lark.json() == viewer[LARK]


async def test_the_plain_series_say_the_status_and_each_reason(world: World) -> None:
    series = await world.series()
    clusters = {c["name"]: c for c in series["cluster"]}
    herzi = clusters[HERZI]
    assert (herzi["status"], herzi["ocp_version"], herzi["nodes_ready"]) == (
        "error",
        "4.18.56",
        "6",
    )
    assert clusters[LARK]["status"] == "unread"
    assert clusters[LARK].get("ocp_version", "") == clusters[LARK].get("nodes_ready", "") == ""
    found = [p for p in series["cluster_problem"] if p["name"] == HERZI]
    assert {(p.get("node_pool", ""), p["problem"]) for p in found} == {
        ("", f"Degraded=True reason=EtcdDegraded msg={DEGRADED}"),
        ("small", f"Ready=False reason=WaitingForNodes msg={SHORT}"),
        ("small", "4 of 5 nodes ready"),
    }
    [lark] = [p for p in series["cluster_problem"] if p["name"] == LARK]
    assert "has no HostedCluster" in lark["problem"]


async def test_a_network_that_reads_no_mce_says_so(without_status: World, support: Any) -> None:
    for path in (f"/clusters/{HERZI}/status", "/clusters/bulk-status"):
        answer = await without_status.get(NETWORK2 + path, support.ALICE)
        assert (answer.status_code, answer.json()["code"]) == (501, "FEATURE_DISABLED")
        assert "network2 sends no live status" in answer.json()["detail"]
    series = await without_status.series()
    assert series["cluster_problem"] == []
    assert not any(c.get("status") for c in series["cluster"])


async def test_a_status_that_does_not_read_is_unknown_never_healthy(
    world: World, support: Any
) -> None:
    view = world.app.state.day1.networks.view(support.OTHER_NETWORK)
    broken = {"cluster_name": HERZI, "node_pools": "?"}
    items = tuple(
        dataclasses.replace(
            c, status=broken if c.name == HERZI else None if c.name == KV else c.status
        )
        for c in view.copy.clusters
    )
    object.__setattr__(view.copy, "clusters", items)
    every = (await world.get(f"{NETWORK2}/clusters/bulk-status", support.ALICE)).json()
    assert every[HERZI]["error"] == "the live status network2 sent could not be read"
    assert every[KV]["error"] == "network2 sent no live status for this cluster"
