"""server-scan's servers by node type and site, and each zone's spares (ADR-0072, 2026-12-03).

A new cluster's nodes are servers herzi installs from server-scan: the MCE's
free Agents are spares, kept for repairs. ``GET /node-types/servers`` counts
server-scan's servers by the node type and site their names give, per zone
once server-scan records one; ``GET /mces/{mce}/node-types`` gives each zone
its spares when the hub is read.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from typing import Any

import httpx
from fastapi import FastAPI

from wingman_core.domain.users import User
from wingman_day1.domain.errors import HubDeniedError
from wingman_day1.domain.machines import AGENT_MACHINE_REF_LABEL, INFRA_ENV_LABEL, AgentObservation
from wingman_day1.domain.servers import ServerRow
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FREE_AGENT, FakeHubApi
from wingman_day1.integrations.server_scan.infrastructure.fake import FakeServerInventory

Auth = Callable[[User], dict[str, str]]
SITE1_A = "ocp4-prod-mce-site1-a"
SERVERS = "/api/day1/node-types/servers"


def server(name: str, state: str = "AVAILABLE", **fields: object) -> ServerRow:
    values: dict[str, object] = {"id": f"srv_{name}", "name": name, "state": state}
    values["health"] = "HEALTHY"
    values.update(fields)
    return ServerRow(**values)  # ty: ignore[invalid-argument-type]


FLEET = [
    server("ocp-c200-mtl-site1-a1"),
    server("ocp-c200-mtl-site1-a2", health="CRITICAL"),
    server("ocp-c200-mtl-site1-a3", "INSTALLED"),
    server("ocp-c200-mtl-site2-b1"),
    server("ocp-dell-r660-site1-128c-1024gb-DL01"),
]


def build(support: Any, gitlab: Any, identity: Any, clock: Any, **kwargs: Any) -> FastAPI:
    hub = kwargs.pop("hub", None)
    return support.build_app(
        gitlab=gitlab, hub=hub, identity=identity, day2=FakeDay2Addons(), clock=clock, **kwargs
    )


async def serve(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


async def test_every_sites_node_types_from_server_scans_names(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    """A name off the convention serves none; until server-scan records zones, all are any zone."""
    inventory = FakeServerInventory(FLEET)
    async for client in serve(build(support, gitlab, identity, clock, inventory=inventory)):
        response = await client.get(SERVERS, headers=auth(support.ALICE))
    assert response.status_code == 200
    assert response.json() == {
        "site": None,
        "read": True,
        "detail": None,
        "zones_known": False,
        "node_types": [
            {
                "node_type": "c200-mtl",
                "site": "site1",
                "total": 3,
                "ready": 1,
                "needs_fix": 1,
                "zones": [],
                "any_zone": {"ready": 1, "needs_fix": 1},
            },
            {
                "node_type": "c200-mtl",
                "site": "site2",
                "total": 1,
                "ready": 1,
                "needs_fix": 0,
                "zones": [],
                "any_zone": {"ready": 1, "needs_fix": 0},
            },
        ],
    }


async def test_one_site_and_its_zones_once_server_scan_records_them(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    rows = [
        server("ocp-c200-mtl-site1-a1", zone="az1"),
        server("ocp-c200-mtl-site1-a2", zone="az2"),
        server("ocp-c200-mtl-site1-a3"),
        server("ocp-c200-mtl-site2-b1", zone="az1"),
    ]
    inventory = FakeServerInventory(rows)
    async for client in serve(build(support, gitlab, identity, clock, inventory=inventory)):
        response = await client.get(SERVERS, params={"site": "site1"}, headers=auth(support.ALICE))
    body = response.json()
    assert (body["site"], body["zones_known"]) == ("site1", True)
    (found,) = body["node_types"]
    assert found["zones"] == [
        {"zone": "az1", "ready": 1, "needs_fix": 0},
        {"zone": "az2", "ready": 1, "needs_fix": 0},
    ]
    assert (found["any_zone"], found["ready"]) == ({"ready": 1, "needs_fix": 0}, 3)


async def test_without_server_scan_the_counts_are_unknown_never_zero(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    down = FakeServerInventory(FLEET, unavailable=True)
    async for client in serve(build(support, gitlab, identity, clock)):
        none = (await client.get(SERVERS, headers=auth(support.ALICE))).json()
    async for client in serve(build(support, gitlab, identity, clock, inventory=down)):
        failed = (await client.get(SERVERS, headers=auth(support.ALICE))).json()
    assert (none["read"], none["detail"], none["node_types"]) == (
        False,
        "server-scan is not configured (SERVER_SCAN_URL is empty).",
        [],
    )
    assert failed["read"] is False
    assert failed["detail"].startswith("server-scan could not be read: ")


async def test_server_counts_are_an_admins_read(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    inventory = FakeServerInventory(FLEET)
    async for client in serve(build(support, gitlab, identity, clock, inventory=inventory)):
        response = await client.get(SERVERS, headers=auth(support.VIEWER))
    assert (response.status_code, response.json()["code"]) == (403, "FORBIDDEN")


def agent(name: str, infra_env: str, *, bound: bool = False) -> AgentObservation:
    labels = {INFRA_ENV_LABEL: infra_env}
    if bound:
        labels[AGENT_MACHINE_REF_LABEL] = f"machine-{name}"
    return AgentObservation(name, labels, approved=True, conditions=FREE_AGENT)


async def test_each_zone_says_its_spares_the_free_agents_kept_for_repairs(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    hub = FakeHubApi(
        infra_envs={SITE1_A: {"inventory": ["c200-mtl-az1", "c200-mtl-az2"]}},
        agents={
            (SITE1_A, "inventory"): [
                agent("a", "c200-mtl-az1"),
                agent("b", "c200-mtl-az1"),
                agent("c", "c200-mtl-az2", bound=True),
            ]
        },
    )
    async for client in serve(build(support, gitlab, identity, clock, hub=hub)):
        response = await client.get(
            f"/api/day1/mces/{SITE1_A}/node-types", headers=auth(support.ALICE)
        )
    (found,) = response.json()
    assert [(z["zone"], z["spares"]) for z in found["zones"]] == [("az1", 2), ("az2", 0)]


async def test_agents_that_cannot_be_listed_leave_the_spares_unknown_not_the_node_types(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    class NoAgents(FakeHubApi):
        async def infra_env_agents(self, mce: str, **kwargs: Any) -> list[AgentObservation]:
            raise HubDeniedError("agents are not listable (fake)")

    hub = NoAgents(infra_envs={SITE1_A: {"inventory": ["c200-mtl-az1"]}})
    async for client in serve(build(support, gitlab, identity, clock, hub=hub)):
        response = await client.get(
            f"/api/day1/mces/{SITE1_A}/node-types", headers=auth(support.ALICE)
        )
    (found,) = response.json()
    assert (found["source"], found["zones"][0]["spares"]) == ("hub", None)
