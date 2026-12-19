"""``/api/day1/policies`` over HTTP: the fixture's policies, a preview, and their MRs (ADR-0076)."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

import httpx

from wingman_core.domain.git import RepoPath
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab

Auth = Callable[[User], dict[str, str]]
URL = "/api/day1/policies"


def document(spec: Mapping[str, object], name: str = "fewer-nodes") -> dict[str, object]:
    return {
        "apiVersion": "wingman.io/v1",
        "kind": "Policy",
        "metadata": {"name": name, "description": "A smaller cluster."},
        "spec": spec,
    }


def nodes(maximum: int) -> dict[str, object]:
    return {"limit": {"measure": "cluster-nodes", "max": maximum}}


async def listed(client: httpx.AsyncClient, auth: Auth, support: Any) -> dict[str, Any]:
    response = await client.get(URL, headers=auth(support.ALICE))
    assert response.status_code == 200, response.text
    return {p["name"]: p for p in response.json()}


async def test_the_fixture_policies_are_listed_with_what_each_finds(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    found = await listed(client, auth, support)
    assert list(found) == [
        "chrony-to-ntp",
        "freeze-holidays",
        "freeze-site2-incident",
        "generic-network",
        "max-nodes-per-cluster",
        "max-servers-per-mce",
        "ring-buffer-v1",
    ]
    nodes_limit = found["max-nodes-per-cluster"]
    assert (nodes_limit["kind"], nodes_limit["summary"]) == ("limit", "cluster-nodes ≤ 40")
    assert nodes_limit["policy"]["spec"] == {"limit": {"measure": "cluster-nodes", "max": 40}}
    assert nodes_limit["over"] == [] and nodes_limit["measured"] == 16
    assert nodes_limit["last_commit_id"]
    servers = found["max-servers-per-mce"]
    assert servers["unmeasured"] == (
        "server-scan is not set up here (SERVER_SCAN_URL): MCEs are not measured"
    )
    chrony = found["chrony-to-ntp"]
    on = {c["cluster"]: c for c in chrony["on_from"]}
    assert set(on) >= {"ocp4-prod-lark-site1", "ocp4-prod-heron-site1"}
    assert on["ocp4-prod-lark-site1"]["nodepools"] == [
        "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb",
        "prod-lark-site1-dell-r760-site1-64c-512gb-20tb",
    ]
    assert chrony["defaults"] is True, "nodepool-defaults.yaml lists chrony"
    assert chrony["policy"]["spec"]["replace"]["deadline"] == "2027-03-31"
    assert chrony["overdue"] is False
    network = found["generic-network"]
    assert {c["cluster"] for c in network["on_from"]} == {
        "ocp4-prod-lark-site1",
        "ocp4-prod-heron-site1",
    }


async def test_a_limit_is_measured_against_server_scan_when_it_answers(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
    from wingman_day1.infrastructure.fakes.fleet import load_fleet
    from wingman_day1.integrations.server_scan.infrastructure.fake import (
        FakeServerInventory,
        default_fleet_file,
    )

    inventory = FakeServerInventory(load_fleet(default_fleet_file())[0])
    app = support.build_app(
        gitlab=gitlab, hub=None, identity=None, day2=FakeDay2Addons(), clock=clock,
        inventory=inventory, SERVER_SCAN_URL="http://server-scan.test",
    )  # fmt: skip
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        found = await listed(client, auth, support)
        servers = found["max-servers-per-mce"]
        assert servers["over"] == [
            {
                "name": "ocp4-prod-mce-site1-a",
                "site": "site1",
                "mce": "ocp4-prod-mce-site1-a",
                "count": 23,
            }
        ]
        assert servers["measured"] == 8, "every MCE and seed folder of the day1 repo"


async def test_a_preview_says_what_a_new_policy_would_find_and_writes_nothing(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    response = await client.post(
        f"{URL}/preview", json=document(nodes(4)), headers=auth(support.ALICE)
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["exists"] is False
    assert [c["name"] for c in body["over"]] == ["ocp4-prod-lark-site1"]
    assert body["over"][0]["count"] == 5
    existing = document(nodes(4), "max-nodes-per-cluster")
    again = await client.post(f"{URL}/preview", json=existing, headers=auth(support.ALICE))
    assert again.json()["exists"] is True
    project = await gitlab.get_project(support.DAY1)
    assert await gitlab.list_merge_requests(project.id) == []


async def test_a_preview_lists_what_mc_files_lacks_instead_of_refusing(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    swap = {"replace": {"machineConfig": {"from": "nic-ring-buffer", "to": "nic-ring-bufer"}}}
    body = (
        await client.post(f"{URL}/preview", json=document(swap), headers=auth(support.ALICE))
    ).json()
    assert body["problems"] == [
        "spec.replace.machineConfig.to: 'nic-ring-bufer' is not in mc-files/ "
        "(did you mean 'nic-ring-buffer'?)"
    ]
    assert len(body["on_from"]) >= 1


async def test_creating_a_policy_opens_an_mr_another_admin_approves(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    created = await client.post(URL, json=document(nodes(4)), headers=auth(support.ALICE))
    assert created.status_code == 201, created.text
    mr = created.json()
    assert mr["title"] == "[Wingman/Day1] Create policy fewer-nodes"
    assert mr["repo"] == "day1"
    assert {"wingman", "day1", "create"} <= set(mr["labels"])
    detail = (
        await client.get(f"/api/day1/approvals/{mr['iid']}", headers=auth(support.ALICE))
    ).json()
    [diff] = detail["diffs"]
    assert diff["new_path"] == "policies/fewer-nodes.yaml" and diff["new_file"] is True
    assert "max: 4" in diff["diff"]
    own = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve",
        json={"sha": detail["mr"]["sha"]},
        headers=auth(support.ALICE),
    )
    assert own.status_code == 403, "nobody approves their own policy"
    approved = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve",
        json={"sha": detail["mr"]["sha"]},
        headers=auth(support.BOB),
    )
    assert approved.status_code == 200, approved.text
    found = await listed(client, auth, support)
    assert [c["name"] for c in found["fewer-nodes"]["over"]] == ["ocp4-prod-lark-site1"]


async def test_a_policy_mr_is_an_admins_alone(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    mr = (await client.post(URL, json=document(nodes(4)), headers=auth(support.ALICE))).json()
    viewer = auth(support.VIEWER)
    assert (await client.get("/api/day1/approvals", headers=viewer)).json() == []
    hidden = await client.get(f"/api/day1/approvals/{mr['iid']}", headers=viewer)
    assert hidden.status_code == 404


async def test_a_viewer_reads_and_writes_no_policy(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    viewer = auth(support.VIEWER)
    assert (await client.get(URL, headers=viewer)).status_code == 403
    assert (await client.get(f"{URL}/chrony-to-ntp", headers=viewer)).status_code == 403
    preview = await client.post(f"{URL}/preview", json=document(nodes(4)), headers=viewer)
    assert preview.status_code == 403
    assert (await client.post(URL, json=document(nodes(4)), headers=viewer)).status_code == 403


async def test_a_save_is_refused_when_mc_files_lacks_the_target_or_the_name_is_taken(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    swap = {"replace": {"machineConfig": {"from": "nic-ring-buffer", "to": "nic-ring"}}}
    refused = await client.post(URL, json=document(swap), headers=auth(support.ALICE))
    assert refused.status_code == 422, refused.text
    assert "is not in mc-files/" in refused.json()["details"]["problems"][0]
    taken = document(nodes(40), "max-nodes-per-cluster")
    conflict = await client.post(URL, json=taken, headers=auth(support.ALICE))
    assert conflict.status_code == 409, conflict.text


async def test_a_document_that_breaks_a_rule_is_a_422_problem(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    bad = document({"limit": {"measure": "cluster-cpus", "max": 4}})
    response = await client.post(URL, json=bad, headers=auth(support.ALICE))
    assert response.status_code == 422
    assert response.headers["content-type"].startswith("application/problem+json")


async def test_editing_and_removing_a_policy_open_mrs_guarded_by_the_read(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    current = (await client.get(f"{URL}/max-nodes-per-cluster", headers=alice)).json()
    commit = current["last_commit_id"]
    changed = document(nodes(30), "max-nodes-per-cluster")
    updated = await client.put(
        f"{URL}/max-nodes-per-cluster?last_commit_id={commit}", json=changed, headers=alice
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["title"] == "[Wingman/Day1] Update policy max-nodes-per-cluster"
    renamed = await client.put(
        f"{URL}/max-nodes-per-cluster", json=document(nodes(3)), headers=alice
    )
    assert renamed.status_code == 422
    removed = await client.delete(f"{URL}/chrony-to-ntp?last_commit_id={commit}", headers=alice)
    assert removed.status_code == 200, removed.text
    assert removed.json()["title"] == "[Wingman/Day1] Delete policy chrony-to-ntp"
    missing = await client.delete(f"{URL}/nowhere", headers=alice)
    assert missing.status_code == 404


async def test_a_policy_moved_since_its_read_is_a_conflict(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    alice = auth(support.ALICE)
    commit = (await client.get(f"{URL}/max-nodes-per-cluster", headers=alice)).json()[
        "last_commit_id"
    ]
    path = "policies/max-nodes-per-cluster.yaml"
    project = await gitlab.get_project(support.DAY1)
    text = (await gitlab.read_file(project.id, RepoPath(path), "main")).content
    await support.push(
        gitlab, support.DAY1, branch="main", file=path, content=text.replace("40", "41")
    )
    response = await client.put(
        f"{URL}/max-nodes-per-cluster?last_commit_id={commit}",
        json=document(nodes(30), "max-nodes-per-cluster"),
        headers=alice,
    )
    assert response.status_code == 409, response.text


async def test_a_broken_policy_file_is_listed_with_its_error_and_limits_nothing(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await support.push(
        gitlab, support.DAY1, branch="main", file="policies/broken.yaml", content="spec: [\n"
    )
    found = await listed(client, auth, support)
    assert found["broken"]["load_error"] == "the policy is not valid YAML"
    assert found["broken"]["kind"] is None and found["broken"]["policy"] is None


async def test_editing_a_policy_file_in_review_keeps_it_a_policy(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    mr = (await client.post(URL, json=document(nodes(4)), headers=alice)).json()
    path = "policies/fewer-nodes.yaml"
    refused = await client.put(
        f"/api/day1/approvals/{mr['iid']}",
        json={"files": [{"path": path, "content": "spec: {limit: {max: -1}}\n"}]},
        headers=auth(support.BOB),
    )
    assert refused.status_code == 422, refused.text
    assert refused.json()["detail"] == f"the edit of {path} is not valid"
