"""An MCE's own nodes over HTTP: from its API, else from server-scan, else unknown (ADR-0082)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.domain.mce_capacity import NodeObservation
from wingman_day1.domain.mce_workflows import AddNodesRequest, BondMode, RunKind
from wingman_day1.domain.servers import ServerRow
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FakeHubApi
from wingman_day1.infrastructure.fakes.mce_workflows import FakeMceWorkflows
from wingman_day1.integrations.server_scan.infrastructure.fake import FakeServerInventory

Auth = Callable[[User], dict[str, str]]
MCE = "ocp4-prod-mce-site1-a"
SEED = "ocp4-prod-seed-site1-az1-a"
NODES = f"/api/day1/mces/{MCE}/nodes"
OWN = ServerRow("srv_1", "ocp-r760-mtl-site1-dl0001", "INSTALLED", "HEALTHY", cluster_name=MCE)
OFF = "Live status is off (CLUSTER_STATUS_ENABLED=false)."
NO_SCAN = "server-scan is not configured (SERVER_SCAN_URL)."
FROM_SCAN = {
    "name": OWN.name,
    "role": "worker",
    "state": None,
    "pods": None,
    "allocatable_pods": None,
}


@pytest.fixture
def ask(support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth) -> Callable[..., Any]:
    """``GET`` a path of an app with this hub and this server-scan, as an admin unless told."""

    async def get(
        path: str = NODES,
        *,
        hub: FakeHubApi | None = None,
        rows: list[ServerRow] | None = None,
        unavailable: bool = False,
        user: User | None = None,
    ) -> httpx.Response:
        inventory = FakeServerInventory(rows, unavailable=unavailable) if rows is not None else None
        app = support.build_app(
            gitlab=gitlab, hub=hub, identity=None, day2=FakeDay2Addons(), clock=clock,
            inventory=inventory,
        )  # fmt: skip
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
            return await client.get(path, headers=auth(user or support.ALICE))

    return get


def hub(**more: Any) -> FakeHubApi:
    nodes = [
        NodeObservation("master-0", True, False, True, 250),
        NodeObservation("worker-1", True, True, False, 250),
        NodeObservation("worker-0", True, False, False, 250),
    ]
    pods = {"master-0": 120, "worker-0": 200}
    return FakeHubApi(nodes={MCE: nodes}, pods={MCE: pods}, **more)


async def test_with_live_status_every_node_comes_from_the_mce(ask: Any) -> None:
    answer = await ask(hub=hub(), rows=[OWN])
    assert answer.status_code == 200, answer.text
    assert answer.json() == {
        "mce": MCE,
        "source": "hub",
        "detail": None,
        "nodes": [
            {"name": n, "role": r, "state": s, "pods": p, "allocatable_pods": 250}
            for n, r, s, p in (
                ("worker-0", "worker", "ready", 200),
                ("worker-1", "worker", "cordoned", 0),
                ("master-0", "control-plane", "ready", 120),
            )
        ],
    }


async def test_with_live_status_off_the_physical_workers_come_from_server_scan(ask: Any) -> None:
    answer = await ask(rows=[OWN])
    assert answer.json() == {
        "mce": MCE,
        "source": "server-scan",
        "detail": OFF,
        "nodes": [FROM_SCAN],
    }


@pytest.mark.parametrize(
    ("more", "why"),
    [
        ({"denied": [MCE]}, "Its token may not list nodes"),
        ({"unavailable": [MCE]}, "Its nodes could not be read"),
    ],
)
async def test_an_mce_that_cannot_be_read_falls_back_and_says_why(
    ask: Any, more: dict[str, list[str]], why: str
) -> None:
    body = (await ask(hub=hub(**more), rows=[OWN])).json()
    assert (body["source"], body["nodes"]) == ("server-scan", [FROM_SCAN])
    assert body["detail"].startswith(why)


async def test_an_mce_wingman_has_no_token_for_falls_back_and_says_so(ask: Any) -> None:
    body = (await ask(f"/api/day1/mces/{SEED}/nodes", hub=hub(), rows=[])).json()
    assert body == {
        "mce": SEED,
        "source": "server-scan",
        "detail": f"Wingman has no token for {SEED} (MCE_TOKENS_FILE).",
        "nodes": [],
    }


async def test_with_neither_the_nodes_are_unknown_never_none(ask: Any) -> None:
    body = (await ask()).json()
    assert (body["source"], body["nodes"]) == (None, [])
    assert body["detail"] == f"{OFF} {NO_SCAN}"


async def test_a_failing_server_scan_leaves_them_unknown_too(ask: Any) -> None:
    body = (await ask(rows=[OWN], unavailable=True)).json()
    assert (body["source"], body["nodes"]) == (None, [])
    assert body["detail"].startswith(f"{OFF} server-scan could not be read: ")


async def test_only_an_admin_asks_and_only_about_an_mce_of_the_repo(ask: Any, support: Any) -> None:
    assert (await ask(rows=[], user=support.VIEWER)).status_code == 403
    missing = await ask("/api/day1/mces/ocp4-prod-mce-site9-a/nodes", rows=[])
    assert missing.status_code == 404


async def test_the_demos_finished_run_makes_a_node_of_the_mce() -> None:
    now = datetime(2026, 12, 28, 12, tzinfo=UTC)
    free = ServerRow("srv_2", "ocp-r760-mtl-site1-dl0002", "AVAILABLE", "HEALTHY", vendor="dell")
    mce = hub()
    runs = FakeMceWorkflows(FakeServerInventory([free]), clock=lambda: now, joined=mce.join)
    await runs.add_nodes(AddNodesRequest(MCE, (free.name,), "/dev/sda", BondMode.LACP, "alice"))
    assert free.name not in [n.name for n in await mce.nodes(MCE)]
    now += timedelta(hours=1)
    [run] = await runs.runs(RunKind.ADD_NODE)
    assert run.status == "completed"
    assert free.name in [n.name for n in await mce.nodes(MCE)]
