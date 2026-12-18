"""A cluster's pending replacements, and Apply: one MR that takes one (ADR-0076, stage d).

The cluster page lists each replacement still pending on the cluster, with
the NodePools it would change and whether it is overdue. Apply opens the
cluster's own merge request that swaps it on every one of them; a flavor
cluster is refused (its flavor's next version carries it), as is a cluster
nothing on which lists what the policy replaces.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab

Auth = Callable[[User], dict[str, str]]
LARK = "ocp4-prod-lark-site1"
BASE = f"/api/day1/clusters/{LARK}"
LARK_PATH = f"sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/{LARK}.yaml"
WEBHOOK = {"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"}
POOLS = [
    "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb",
    "prod-lark-site1-dell-r760-site1-64c-512gb-20tb",
]


async def told(client: httpx.AsyncClient, gitlab: InMemoryGitLab, support: Any) -> None:
    """Tell day1 its repo moved (the GitLab webhook)."""
    pid = await support.project_id(gitlab, support.DAY1)
    await client.post("/api/webhooks/gitlab", json={"project": {"id": pid}}, headers=WEBHOOK)


async def test_the_cluster_lists_each_pending_replacement_and_its_nodepools(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = (await client.get(f"{BASE}/policies", headers=auth(support.ALICE))).json()
    assert body["flavor"] is None
    chrony, network = body["pending"]
    assert {k: chrony[k] for k in ("policy", "source", "target", "deadline", "overdue")} == {
        "policy": "chrony-to-ntp",
        "source": "workers-chrony-configuration",
        "target": "worker-ntp-configuration",
        "deadline": "2027-03-31",
        "overdue": False,
    }
    assert [p["name"] for p in chrony["nodepools"]] == POOLS
    assert (network["policy"], network["network"]) == ("generic-network", True)
    assert [p["replaced"] for p in network["nodepools"]] == [
        ["nm-conf-prod-lark-site1-dell"],
        ["nm-conf-prod-lark-site1-dell-data"],
    ]


async def test_a_replacement_past_its_deadline_is_overdue(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    late = (
        "apiVersion: wingman.io/v1\nkind: Policy\nmetadata:\n  name: chrony-to-ntp\nspec:\n"
        "  replace:\n    machineConfig:\n      from: workers-chrony-configuration\n"
        "      to: worker-ntp-configuration\n    deadline: 2026-01-31\n"
    )
    await support.push(
        gitlab, support.DAY1, branch="main", file="policies/chrony-to-ntp.yaml", content=late
    )
    await told(client, gitlab, support)
    body = (await client.get(f"{BASE}/policies", headers=auth(support.ALICE))).json()
    assert body["pending"][0]["overdue"] is True


async def test_apply_opens_the_clusters_own_mr_swapping_every_nodepool(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    commit = (await client.get(BASE, headers=alice)).json()["last_commit_id"]
    response = await client.post(
        f"{BASE}/policies/chrony-to-ntp/apply", json={"last_commit_id": commit}, headers=alice
    )
    assert response.status_code == 201, response.text
    mr = response.json()
    assert mr["title"] == f"[Wingman/Day1] Modify cluster {LARK} to policy chrony-to-ntp"
    assert "Every node of these NodePools rolls." in mr["description"]
    [diff] = (await client.get(f"/api/day1/approvals/{mr['iid']}", headers=alice)).json()["diffs"]
    assert diff["new_path"] == LARK_PATH
    removed = [line for line in diff["diff"].splitlines() if line.startswith("-  - name")]
    assert removed == ["-  - name: workers-chrony-configuration"] * 2
    assert diff["diff"].count("+  - name: worker-ntp-configuration") == 2


async def test_apply_is_refused_for_a_flavor_cluster_and_where_nothing_is_listed(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    alice = auth(support.ALICE)
    herzi = await client.post(
        "/api/day1/clusters/ocp4-prod-herzi-site1/policies/chrony-to-ntp/apply",
        json={},
        headers=alice,
    )
    assert herzi.status_code == 422, herzi.text
    assert "nothing to replace" in herzi.json()["detail"]
    yaml = (await client.get(BASE, headers=alice)).json()["yaml"]
    header = '# specName: "agent-standard"\n# specVersion: "1.0.0"\n'
    await support.push(gitlab, support.DAY1, branch="main", file=LARK_PATH, content=header + yaml)
    await told(client, gitlab, support)
    flavored = await client.post(f"{BASE}/policies/chrony-to-ntp/apply", json={}, headers=alice)
    assert flavored.status_code == 422, flavored.text
    assert flavored.json()["detail"] == f"cluster {LARK} follows flavor agent-standard"
    listed = (await client.get(f"{BASE}/policies", headers=alice)).json()
    assert listed["flavor"] == "agent-standard", "the page links its flavor instead of Apply"


async def test_apply_is_guarded_by_the_read_and_an_admins_alone(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    alice = auth(support.ALICE)
    lark = (await client.get(BASE, headers=alice)).json()
    moved = lark["yaml"].replace('mador: "7"', 'mador: "8"')
    await support.push(gitlab, support.DAY1, branch="main", file=LARK_PATH, content=moved)
    stale = await client.post(
        f"{BASE}/policies/chrony-to-ntp/apply",
        json={"last_commit_id": lark["last_commit_id"]},
        headers=alice,
    )
    assert stale.status_code == 409, stale.text
    missing = await client.post(f"{BASE}/policies/nowhere/apply", json={}, headers=alice)
    assert missing.status_code == 404
    viewer = await client.post(
        f"{BASE}/policies/chrony-to-ntp/apply", json={}, headers=auth(support.VIEWER)
    )
    assert viewer.status_code == 403
