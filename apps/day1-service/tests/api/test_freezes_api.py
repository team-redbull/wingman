"""Change freezes over HTTP (ADR-0079): the board, ``423 CHANGES_FROZEN`` on each write, and Lift.

The fixture's freezes are upcoming at the tests' clock (2026-11-07); each
test puts the freeze it needs on main, as a merged MR would, and tells day1
by the webhook.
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
from wingman_day1.infrastructure.fakes.mce_workflows import FakeMceWorkflows
from wingman_day1.infrastructure.fakes.scale import FakePool, FakeScaleWorkflow
from wingman_day1.infrastructure.fakes.upgrade import FakeUpgradeWorkflow
from wingman_day1.infrastructure.fakes.upgrade_script import (
    default_upgrade_file,
    load_upgrade_script,
)
from wingman_day1.integrations.server_scan.infrastructure.fake import (
    FakeServerInventory,
    default_fleet_file,
)

Auth = Callable[[User], dict[str, str]]
LARK = "ocp4-prod-lark-site1"
AMIT = "ocp4-prep-amit-site2-a"
SITE1_A = "ocp4-prod-mce-site1-a"
SMALL = "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb"
WEBHOOK = {"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"}
UNTIL = "2026-11-30T18:00:00Z"


async def _pools(_cluster: str) -> Sequence[FakePool]:
    return (FakePool(SMALL, "dell-r660-site1-128c-1024gb-5tb", 3),)


@pytest.fixture
async def client(
    support: Any, gitlab: InMemoryGitLab, clock: Any, hub: Any
) -> AsyncIterator[httpx.AsyncClient]:
    """Every workflow Wingman starts, on fakes: a freeze must refuse each."""
    inventory = FakeServerInventory(load_fleet(default_fleet_file())[0])
    app = support.build_app(
        gitlab=gitlab, hub=hub, identity=None, day2=FakeDay2Addons(), clock=clock,
        inventory=inventory, add_server=FakeAddServerWorkflow(inventory, clock=clock),
        upgrade=FakeUpgradeWorkflow(load_upgrade_script(default_upgrade_file()), clock=clock),
        scale=FakeScaleWorkflow(clock=clock, pools=_pools), day1_upgrades=True,
        mces=FakeMceWorkflows(inventory, clock=clock), DAY1_CREATE_MCES=True,
        DAY1_ADD_MCE_NODES=True,
        DAY1_ADD_SERVERS=True, workflows_api_url="http://workflows.test",
        server_scan_url="http://server-scan.test",
    )  # fmt: skip
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as c:
        yield c


async def freeze(
    client: httpx.AsyncClient,
    gitlab: InMemoryGitLab,
    support: Any,
    *,
    name: str = "freeze-now",
    sites: Sequence[str] = (),
    mces: Sequence[str] = (),
    starts: str | None = None,
) -> None:
    """A freeze on main from now (or ``starts``) until ``UNTIL``, as a merged MR leaves it."""
    lines = [
        "apiVersion: wingman.io/v1",
        "kind: Policy",
        "metadata:",
        f"  name: {name}",
        "spec:",
        "  freeze:",
        "    reason: Incident",
        f"    until: '{UNTIL}'",
    ]
    if starts:
        lines.append(f"    from: '{starts}'")
    if sites or mces:
        lines.append(f"    scope: {{sites: [{', '.join(sites)}], mces: [{', '.join(mces)}]}}")
    content = "\n".join(lines) + "\n"
    await support.push(
        gitlab, support.DAY1, branch="main", file=f"policies/{name}.yaml", content=content
    )
    pid = await support.project_id(gitlab, support.DAY1)
    await client.post("/api/webhooks/gitlab", json={"project": {"id": pid}}, headers=WEBHOOK)


def frozen(response: httpx.Response, name: str = "freeze-now") -> None:
    assert response.status_code == 423, response.text
    problem = response.json()
    assert problem["code"] == "CHANGES_FROZEN"
    assert problem["details"] == {
        "policy": name,
        "reason": "Incident",
        "until": "2026-11-30T18:00:00+00:00",
    }
    assert problem["detail"] == f"changes are frozen until 2026-11-30 18:00 UTC ({name}): Incident"


async def lark(client: httpx.AsyncClient, auth: Auth, support: Any) -> dict[str, Any]:
    return (await client.get(f"/api/day1/clusters/{LARK}", headers=auth(support.ALICE))).json()


async def edit(
    client: httpx.AsyncClient, auth: Auth, support: Any, name: str = LARK
) -> httpx.Response:
    current = (await client.get(f"/api/day1/clusters/{name}", headers=auth(support.ALICE))).json()
    body = {
        "updated_yaml": current["yaml"] + "\n# frozen?\n",
        "change_summary": "edit",
        "last_commit_id": current["last_commit_id"],
    }
    return await client.patch(f"/api/day1/clusters/{name}", json=body, headers=auth(support.ALICE))


# ── The board ────────────────────────────────────────────────────────────────


async def test_the_board_says_each_freeze_state_and_a_viewer_reads_it_without_mces(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await freeze(client, gitlab, support, sites=["site1"], mces=[SITE1_A])
    board = (await client.get("/api/day1/freezes", headers=auth(support.ALICE))).json()
    states = {f["name"]: f["state"] for f in board["freezes"]}
    assert states == {
        "freeze-now": "active",
        "freeze-site2-incident": "upcoming",  # December, after the tests' clock
        "freeze-holidays": "upcoming",
    }
    now = next(f for f in board["freezes"] if f["name"] == "freeze-now")
    assert (now["sites"], now["mces"], now["whole_platform"]) == (["site1"], [SITE1_A], False)
    assert now["starts"] is None and now["last_commit_id"]
    assert board["pending"] == []
    viewer = (await client.get("/api/day1/freezes", headers=auth(support.VIEWER))).json()
    seen = next(f for f in viewer["freezes"] if f["name"] == "freeze-now")
    assert (seen["sites"], seen["mces"], seen["last_commit_id"]) == (["site1"], None, None)
    assert viewer["pending"] is None


async def test_a_freeze_waiting_for_its_second_admin_is_pending_then_active(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = {
        "apiVersion": "wingman.io/v1",
        "kind": "Policy",
        "metadata": {"name": "freeze-button"},
        "spec": {"freeze": {"reason": "Incident", "until": UNTIL}},
    }
    mr = (await client.post("/api/day1/policies", json=body, headers=auth(support.ALICE))).json()
    assert mr["title"] == "[Wingman/Day1] Create policy freeze-button"
    board = (await client.get("/api/day1/freezes", headers=auth(support.ALICE))).json()
    assert [(p["name"], p["action"], p["requested_by"]) for p in board["pending"]] == [
        ("freeze-button", "create", "alice")
    ]
    detail = (
        await client.get(f"/api/day1/approvals/{mr['iid']}", headers=auth(support.BOB))
    ).json()
    approved = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve",
        json={"sha": detail["mr"]["sha"]},
        headers=auth(support.BOB),
    )
    assert approved.status_code == 200, approved.text
    board = (await client.get("/api/day1/freezes", headers=auth(support.ALICE))).json()
    made = next(f for f in board["freezes"] if f["name"] == "freeze-button")
    assert (made["state"], made["opened_by"]) == ("active", "alice")
    assert made["started_at"] is not None, "without from, it starts when it merges"
    frozen(await edit(client, auth, support), "freeze-button")


async def test_a_new_freeze_must_end_ahead_and_name_sites_and_mces_that_exist(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = {
        "apiVersion": "wingman.io/v1",
        "kind": "Policy",
        "metadata": {"name": "freeze-bad"},
        "spec": {
            "freeze": {
                "reason": "x",
                "until": "2026-01-01T00:00:00Z",
                "scope": {"sites": ["site9"], "mces": []},
            }
        },
    }
    refused = await client.post("/api/day1/policies", json=body, headers=auth(support.ALICE))
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["problems"] == [
        "spec.freeze.scope.sites: no site 'site9' in the day1 repo",
        "spec.freeze.until: a new freeze ends in the future",
    ]
    named = {**body, "metadata": {"name": "no-prefix"}}
    assert (
        await client.post("/api/day1/policies", json=named, headers=auth(support.ALICE))
    ).status_code == 422


# ── 423 on each write path family ───────────────────────────────────────────


async def test_a_scoped_freeze_refuses_its_clusters_mrs_and_leaves_the_others(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await freeze(client, gitlab, support, sites=["site1"])
    frozen(await edit(client, auth, support))
    current = await lark(client, auth, support)
    deleted = await client.delete(
        f"/api/day1/clusters/{LARK}",
        params={"last_commit_id": current["last_commit_id"]},
        headers=auth(support.ALICE),
    )
    frozen(deleted)
    assert (await edit(client, auth, support, AMIT)).status_code == 200, "site2 is not frozen"
    flavor = {"metadata": {"name": "agent-mini", "version": "1.0.0"}}
    saved = await client.post("/api/day1/specs", json=flavor, headers=auth(support.ALICE))
    assert saved.status_code == 201, "a flavor is the platform's: only a whole freeze holds it"


async def test_a_freeze_refuses_every_workflow_start_in_its_scope(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await support.without_server_limit(gitlab)  # site1-a is over it: the limit would refuse first
    await freeze(client, gitlab, support, mces=[SITE1_A, "ocp4-prod-seed-site1-az1-a"])
    alice = auth(support.ALICE)
    preview = await client.post(
        "/api/day1/clusters/preview", json=support.create_body(), headers=alice
    )
    assert preview.status_code == 200, "a preview writes nothing"
    frozen(await client.post("/api/day1/clusters", json=support.create_body(), headers=alice))
    frozen(
        await client.post(
            f"/api/day1/clusters/{LARK}/scale",
            json={"replicas": 2, "nodepool": SMALL},
            headers=alice,
        )
    )
    frozen(
        await client.post(
            f"/api/day1/clusters/{LARK}/upgrade", json={"target_version": "4.18.56"}, headers=alice
        )
    )
    frozen(
        await client.post(
            f"/api/day1/inventory/mces/{SITE1_A}/infra-envs/dell-r660-site1-128c-1024gb-5tb/add-servers",
            json={"count": 1},
            headers=alice,
        )
    )
    kv = {
        "name": "ocp4-prod-kv-site1-az1-c",
        "zone": "az1",
        "infra_env": "r760-mtl-az1",
        "workers": 3,
    }
    frozen(
        await client.post(
            "/api/day1/seeds/ocp4-prod-seed-site1-az1-a/kv-clusters", json=kv, headers=alice
        )
    )


async def test_a_freeze_refuses_a_new_mce_by_its_site_and_a_node_by_its_mce(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    """ADR-0082: a new MCE has no folder, so its site is what a freeze can name."""
    alice = auth(support.ALICE)
    await freeze(client, gitlab, support, sites=["site1"])
    servers = (await client.get(f"/api/day1/mces/{SITE1_A}/node-candidates", headers=alice)).json()[
        "servers"
    ]
    free = next(s["name"] for s in servers if s["reason"] is None)
    node = {"server_names": [free], "root_device": "/dev/sda"}
    frozen(await client.post(f"/api/day1/mces/{SITE1_A}/nodes", json=node, headers=alice))
    new = {"name": "ocp4-prod-mce-site1-d"}
    frozen(await client.post("/api/day1/sites/site1/mces", json=new, headers=alice))
    elsewhere = {"name": "ocp4-prod-mce-site2-d"}
    started = await client.post("/api/day1/sites/site2/mces", json=elsewhere, headers=alice)
    assert started.status_code == 202, started.text


async def test_a_whole_platform_freeze_refuses_flavors_policies_and_configs_but_never_a_freeze(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await freeze(client, gitlab, support)
    alice, bob = auth(support.ALICE), auth(support.BOB)
    flavor = {"metadata": {"name": "agent-mini", "version": "1.0.0"}}
    frozen(await client.post("/api/day1/specs", json=flavor, headers=alice))
    limit = {
        "apiVersion": "wingman.io/v1",
        "kind": "Policy",
        "metadata": {"name": "fewer"},
        "spec": {"limit": {"measure": "cluster-nodes", "max": 9}},
    }
    frozen(await client.post("/api/day1/policies", json=limit, headers=alice))
    current = (await client.get("/api/day1/policies/freeze-now", headers=alice)).json()
    lift = await client.post(
        "/api/day1/policies/freeze-now/lift",
        json={"last_commit_id": current["last_commit_id"]},
        headers=alice,
    )
    assert lift.status_code == 201, lift.text
    mr = lift.json()
    assert mr["title"] == "[Wingman/Day1] Update policy freeze-now"
    detail = (await client.get(f"/api/day1/approvals/{mr['iid']}", headers=bob)).json()
    [diff] = detail["diffs"]
    assert "+    until: '2026-11-07T12:" in diff["diff"], "until is now, to the minute"
    approved = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve", json={"sha": detail["mr"]["sha"]}, headers=bob
    )
    assert approved.status_code == 200, "merging a freeze's MR is never refused"


async def test_merging_or_editing_an_mr_in_scope_is_refused(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    opened = await edit(client, auth, support)
    assert opened.status_code == 200, opened.text
    mr = opened.json()
    await freeze(client, gitlab, support, sites=["site1"])
    bob = auth(support.BOB)
    detail = (await client.get(f"/api/day1/approvals/{mr['iid']}", headers=bob)).json()
    frozen(
        await client.post(
            f"/api/day1/approvals/{mr['iid']}/approve",
            json={"sha": detail["mr"]["sha"]},
            headers=bob,
        )
    )
    path = detail["diffs"][0]["new_path"]
    edited = await client.put(
        f"/api/day1/approvals/{mr['iid']}",
        json={"files": [{"path": path, "content": "owner: {}\n"}]},
        headers=bob,
    )
    frozen(edited)


async def test_an_upcoming_freeze_refuses_nothing_yet_and_lift_removes_it(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    assert (await edit(client, auth, support, AMIT)).status_code == 200, "site2's is in December"
    alice = auth(support.ALICE)
    current = (await client.get("/api/day1/policies/freeze-holidays", headers=alice)).json()
    assert current["freeze"]["state"] == "upcoming"
    lift = await client.post(
        "/api/day1/policies/freeze-holidays/lift",
        json={"last_commit_id": current["last_commit_id"]},
        headers=alice,
    )
    assert lift.status_code == 201, lift.text
    assert lift.json()["title"] == "[Wingman/Day1] Delete policy freeze-holidays"
    not_one = await client.post(
        "/api/day1/policies/max-nodes-per-cluster/lift", json={}, headers=alice
    )
    assert not_one.status_code == 422
