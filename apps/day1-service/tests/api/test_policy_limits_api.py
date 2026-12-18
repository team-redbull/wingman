"""Limits block growth and keep what is over, over HTTP (ADR-0076, stage b).

``cluster-nodes``: a create over the maximum is refused; Edit cluster, the
edit of a pending MR and a Scale are refused when they take the file's
replicas over it and above what it had; shrinking and other edits pass.
``mce-servers``: Install servers is refused when it takes the MCE over (the
fixture's 20-server limit; the fake fleet's site1-a has 23 servers). Each
refusal names the policy.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable, Sequence
from typing import Any

import httpx
import pytest

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.infrastructure.fakes.add_server import FakeAddServerWorkflow
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.fleet import load_fleet
from wingman_day1.infrastructure.fakes.scale import FakePool, FakeScaleWorkflow
from wingman_day1.integrations.server_scan.infrastructure.fake import (
    FakeServerInventory,
    default_fleet_file,
)

Auth = Callable[[User], dict[str, str]]
LARK = "ocp4-prod-lark-site1"
BASE = f"/api/day1/clusters/{LARK}"
SITE1_A = "ocp4-prod-mce-site1-a"
SITE1_B = "ocp4-prod-mce-site1-b"
LARK_PATH = f"sites/site1/mces/{SITE1_A}/hostedClusters/{LARK}.yaml"
NODE_LIMIT = "policies/max-nodes-per-cluster.yaml"
WEBHOOK = {"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"}
SMALL = "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb"


async def limit_nodes(
    client: httpx.AsyncClient, gitlab: InMemoryGitLab, support: Any, maximum: int
) -> None:
    """Set the fixture's node limit to ``maximum`` on main, and tell day1 (the webhook)."""
    content = (
        "apiVersion: wingman.io/v1\nkind: Policy\nmetadata:\n  name: max-nodes-per-cluster\n"
        f"spec:\n  limit:\n    measure: cluster-nodes\n    max: {maximum}\n"
    )
    await support.push(gitlab, support.DAY1, branch="main", file=NODE_LIMIT, content=content)
    pid = await support.project_id(gitlab, support.DAY1)
    await client.post("/api/webhooks/gitlab", json={"project": {"id": pid}}, headers=WEBHOOK)


async def lark(client: httpx.AsyncClient, auth: Auth, support: Any) -> dict[str, Any]:
    return (await client.get(BASE, headers=auth(support.ALICE))).json()


async def modify(
    client: httpx.AsyncClient, auth: Auth, support: Any, yaml: str, commit: str
) -> httpx.Response:
    body = {"updated_yaml": yaml, "change_summary": "edit", "last_commit_id": commit}
    return await client.patch(BASE, json=body, headers=auth(support.ALICE))


# ── cluster-nodes ────────────────────────────────────────────────────────────


async def test_a_create_over_the_limit_is_refused_naming_the_policy(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = support.create_body()
    body["variables"]["nodepools"] = support.nodepools(
        "dell-r660-site1-128c-1024gb-5tb", "hp-gen11-site1-64c", replicas=21
    )
    response = await client.post(
        "/api/day1/clusters/preview", json=body, headers=auth(support.ALICE)
    )
    assert response.status_code == 422, response.text
    problem = response.json()
    assert problem["detail"] == "cluster ocp4-prod-falcon-site1 would grow over a limit policy"
    assert problem["details"]["problems"] == [
        "policy max-nodes-per-cluster: cluster ocp4-prod-falcon-site1 would have 42 nodes, "
        "over the maximum of 40"
    ]
    body["variables"]["nodepools"] = support.nodepools(
        "dell-r660-site1-128c-1024gb-5tb", "hp-gen11-site1-64c", replicas=20
    )
    at_the_limit = await client.post(
        "/api/day1/clusters/preview", json=body, headers=auth(support.ALICE)
    )
    assert at_the_limit.status_code == 200, at_the_limit.text


async def test_an_edit_may_not_grow_a_cluster_over_the_limit(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    current = await lark(client, auth, support)
    grown = current["yaml"].replace("replicas: 3", "replicas: 39")
    response = await modify(client, auth, support, grown, current["last_commit_id"])
    assert response.status_code == 422, response.text
    assert response.json()["details"]["problems"] == [
        "policy max-nodes-per-cluster: cluster ocp4-prod-lark-site1 would have 41 nodes "
        "(it has 5), over the maximum of 40"
    ]


async def test_a_cluster_already_over_is_kept_may_shrink_and_take_other_edits(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await limit_nodes(client, gitlab, support, 4)  # lark has 5
    current = await lark(client, auth, support)
    yaml, commit = current["yaml"], current["last_commit_id"]
    grown = await modify(client, auth, support, yaml.replace("replicas: 3", "replicas: 4"), commit)
    assert grown.status_code == 422, "further over"
    other = yaml.replace('mador: "7"', 'mador: "8"')
    assert (await modify(client, auth, support, other, commit)).status_code == 200
    shrunk = yaml.replace("replicas: 3", "replicas: 2")
    assert (await modify(client, auth, support, shrunk, commit)).status_code == 200


async def test_the_edit_of_a_pending_mr_may_not_grow_its_cluster_over_the_limit(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    current = await lark(client, auth, support)
    smaller = current["yaml"].replace("replicas: 3", "replicas: 2")
    mr = (await modify(client, auth, support, smaller, current["last_commit_id"])).json()
    await limit_nodes(client, gitlab, support, 4)  # the MR's file has 4
    bob = auth(support.BOB)
    grown = smaller.replace("replicas: 2\n  labels", "replicas: 3\n  labels", 1)
    refused = await client.put(
        f"/api/day1/approvals/{mr['iid']}",
        json={"files": [{"path": LARK_PATH, "content": grown}]},
        headers=bob,
    )
    assert refused.status_code == 422, refused.text
    assert "policy max-nodes-per-cluster" in refused.json()["details"]["problems"][0]
    same = smaller.replace('mador: "7"', 'mador: "9"')
    kept = await client.put(
        f"/api/day1/approvals/{mr['iid']}",
        json={"files": [{"path": LARK_PATH, "content": same}]},
        headers=bob,
    )
    assert kept.status_code == 200, kept.text


async def test_the_cluster_page_reads_its_nodes_against_each_limit(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    alice = auth(support.ALICE)
    within = (await client.get(f"{BASE}/policies", headers=alice)).json()
    assert {k: within[k] for k in ("cluster", "nodes", "limits")} == {
        "cluster": LARK,
        "nodes": 5,
        "limits": [{"policy": "max-nodes-per-cluster", "max": 40, "over": False}],
    }
    await limit_nodes(client, gitlab, support, 4)
    over = (await client.get(f"{BASE}/policies", headers=alice)).json()
    assert over["limits"] == [{"policy": "max-nodes-per-cluster", "max": 4, "over": True}]
    viewer = await client.get(f"{BASE}/policies", headers=auth(support.VIEWER))
    assert viewer.status_code == 403


async def pools(_cluster: str) -> Sequence[FakePool]:
    return (FakePool(SMALL, "dell-r660-site1-128c-1024gb-5tb", 3),)


async def test_a_scale_may_not_grow_a_cluster_over_the_limit(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    scale = FakeScaleWorkflow(clock=clock, pools=pools)
    app = support.build_app(
        gitlab=gitlab, hub=None, identity=None, day2=FakeDay2Addons(), clock=clock, scale=scale,
        workflows_api_url="http://workflows-orchestrator-api.test:8080",
        server_scan_url="http://server-scan.test:8000",
    )  # fmt: skip
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        alice = auth(support.ALICE)
        grow = {"replicas": 39, "nodepool": SMALL}  # 39 + 2 = 41
        refused = await client.post(f"{BASE}/scale", json=grow, headers=alice)
        assert refused.status_code == 422, refused.text
        assert "would have 41 nodes (it has 5)" in refused.json()["details"]["problems"][0]
        within = await client.post(
            f"{BASE}/scale", json={"replicas": 38, "nodepool": SMALL}, headers=alice
        )
        assert within.status_code == 202, within.text


async def test_a_kv_cluster_create_over_the_limit_is_refused(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await limit_nodes(client, gitlab, support, 2)
    seed = "ocp4-prod-seed-site1-az1-a"
    body = {"name": "ocp4-prod-kv-site1-az1-c", "zone": "az1", "infra_env": "r760-mtl-az1"}
    refused = await client.post(
        f"/api/day1/seeds/{seed}/kv-clusters",
        json={**body, "workers": 3},
        headers=auth(support.ALICE),
    )
    assert refused.status_code == 422, refused.text
    assert "would have 3 nodes, over the maximum of 2" in refused.json()["details"]["problems"][0]


# ── mce-servers ──────────────────────────────────────────────────────────────


@pytest.fixture
async def installs(
    support: Any, gitlab: InMemoryGitLab, clock: Any
) -> AsyncIterator[tuple[httpx.AsyncClient, FakeAddServerWorkflow, FakeServerInventory]]:
    inventory = FakeServerInventory(load_fleet(default_fleet_file())[0])
    workflow = FakeAddServerWorkflow(inventory, clock=clock)
    app = support.build_app(
        gitlab=gitlab, hub=None, identity=None, day2=FakeDay2Addons(), clock=clock,
        inventory=inventory, add_server=workflow, DAY1_ADD_SERVERS=True,
        SERVER_SCAN_URL="http://server-scan.test", WORKFLOWS_API_URL="http://workflows.test",
    )  # fmt: skip
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client, workflow, inventory


def add(mce: str, infra_env: str = "dell-r660-site1-128c-1024gb-5tb") -> str:
    return f"/api/day1/inventory/mces/{mce}/infra-envs/{infra_env}/add-servers"


async def test_install_servers_may_not_take_an_mce_over_its_limit(
    installs: tuple[httpx.AsyncClient, FakeAddServerWorkflow, FakeServerInventory],
    auth: Auth,
    support: Any,
) -> None:
    client, workflow, _ = installs
    alice = auth(support.ALICE)
    refused = await client.post(add(SITE1_A), json={"count": 1}, headers=alice)
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["problems"] == [
        "policy max-servers-per-mce: MCE ocp4-prod-mce-site1-a would have 24 servers "
        "(it has 23), over the maximum of 20"
    ]
    assert workflow.starts == [], "nothing was sent"
    within = await client.post(add(SITE1_B), json={"count": 2}, headers=alice)  # 4 + 2
    assert within.status_code == 202, within.text
    over = await client.post(add(SITE1_B), json={"count": 17}, headers=alice)  # 4 + 17
    assert over.status_code == 422


async def test_install_servers_says_why_when_server_scan_does_not_answer(
    installs: tuple[httpx.AsyncClient, FakeAddServerWorkflow, FakeServerInventory],
    auth: Auth,
    support: Any,
) -> None:
    client, workflow, inventory = installs
    inventory.unavailable = True
    response = await client.post(add(SITE1_B), json={"count": 1}, headers=auth(support.ALICE))
    assert response.status_code == 502, response.text
    assert workflow.starts == []
