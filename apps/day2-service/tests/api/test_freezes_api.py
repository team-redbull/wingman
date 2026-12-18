"""Day2's writes during a change freeze (ADR-0079): ``423 CHANGES_FROZEN``, and 502 without day1.

Day2 asks day1 for the freezes before each commit, approval and merge (the
fake day1 here answers what a test sets) and judges the files written:
a cluster's add-on is its site and MCE, a team's catalog the platform's.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

import httpx

from wingman_core.domain.freezes import Freeze
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day2.infrastructure.fake_day1 import FakeDay1Flavors

UNTIL = dt.datetime(2026, 11, 30, 18, 0, tzinfo=dt.UTC)
HERZI = "ocp4-prod-herzi-site1"  # site1, ocp4-prod-mce-site1-a
WREN = "ocp4-prep-wren-site2"  # site2


def problem(response: httpx.Response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert (body["status"], body["code"]) == (status, code)
    return body


def install(client: httpx.AsyncClient, cluster: str, chart: str = "bmhgen") -> Any:
    return client.post(f"/api/day2/clusters/{cluster}/addons/redbull/{chart}", json={})


async def open_mrs(gitlab: InMemoryGitLab) -> list[str]:
    redbull = (await gitlab.get_project("sigs/redbull")).id
    return [mr.title for mr in await gitlab.list_merge_requests(redbull)]


def freeze(*, sites: tuple[str, ...] = (), mces: tuple[str, ...] = ()) -> Freeze:
    return Freeze("freeze-now", "Incident", UNTIL, None, sites, mces)


async def test_a_freeze_refuses_its_clusters_addons_and_leaves_the_others(
    jane: httpx.AsyncClient, flavors: FakeDay1Flavors, gitlab: InMemoryGitLab
) -> None:
    flavors.frozen = [freeze(mces=("ocp4-prod-mce-site1-a",))]
    body = problem(await install(jane, HERZI), 423, "CHANGES_FROZEN")
    assert body["details"] == {
        "policy": "freeze-now",
        "reason": "Incident",
        "until": "2026-11-30T18:00:00+00:00",
    }
    assert body["detail"] == "changes are frozen until 2026-11-30 18:00 UTC (freeze-now): Incident"
    assert await open_mrs(gitlab) == []
    opened = await install(jane, WREN)
    assert opened.status_code == 201, opened.text


async def test_a_team_default_is_the_platform_s_so_only_a_whole_freeze_refuses_it(
    jane: httpx.AsyncClient, flavors: FakeDay1Flavors
) -> None:
    url = "/api/day2/addons/redbull/bmhgen"
    entry = (await jane.get(url)).json()
    sync = {"auto_sync": True, "prune": False, "self_heal": True, "sync_options": []}
    body = {"sync": sync, "last_commit_id": entry["last_commit_id"]}
    plan = (await jane.put(url, params={"dry_run": "true"}, json=body)).json()
    body |= {"confirm_changes": plan["needs_confirmation"], "expected_digest": plan["digest"]}
    flavors.frozen = [freeze()]
    problem(await jane.put(url, json=body), 423, "CHANGES_FROZEN")
    flavors.frozen = [freeze(sites=("site1", "site2"))]
    opened = await jane.put(url, json=body)
    assert opened.status_code == 200, opened.text


async def test_an_mr_opened_before_the_freeze_cannot_be_approved_or_edited_during_it(
    jane: httpx.AsyncClient, bob: httpx.AsyncClient, flavors: FakeDay1Flavors
) -> None:
    change = (await install(jane, HERZI)).json()
    flavors.frozen = [freeze(sites=("site1",))]
    approve = f"/api/day2/approvals/redbull/{change['iid']}/approve"
    problem(await bob.post(approve, json={"sha": change["sha"]}), 423, "CHANGES_FROZEN")
    [path] = [f["path"] for f in change["files"]]
    edit = {"files": [{"path": path, "content": "replicas: 3\n"}], "sha": change["sha"]}
    problem(
        await bob.put(f"/api/day2/approvals/redbull/{change['iid']}", json=edit),
        423,
        "CHANGES_FROZEN",
    )
    flavors.frozen = []
    merged = await bob.post(approve, json={"sha": change["sha"]})
    assert merged.status_code == 200, merged.text
    assert merged.json()["state"] == "merged"


async def test_a_day1_that_does_not_answer_refuses_every_write(
    jane: httpx.AsyncClient, flavors: FakeDay1Flavors, gitlab: InMemoryGitLab
) -> None:
    flavors.unavailable = True
    body = problem(await install(jane, WREN), 502, "DEPENDENCY_UNAVAILABLE")
    assert body["detail"] == "day1 reading the change freezes: unreachable (ConnectError)"
    assert body["details"] == {"dependency": "day1"}
    assert await open_mrs(gitlab) == []
    reads = await jane.get(f"/api/day2/clusters/{WREN}/addons")
    assert reads.status_code == 200, "a read never asks"
