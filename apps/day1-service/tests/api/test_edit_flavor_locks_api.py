"""An edit may not break its flavor, over HTTP (ADR-0075, point 2).

Edit cluster (``PATCH /clusters/{name}``) and the edit of a pending merge
request (``PUT /approvals/{iid}``) are refused, as RFC 9457 problems, when
they break a lock the cluster file held, at the flavor version its header
names. A lock already drifted blocks no unrelated edit; a cluster with no
flavor, or no version, is not checked; a version the specs repo's history
lacks is refused, and a GitLab error while reading the flavor is GitLab's.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx
import pytest
import yaml

from wingman_core.domain.errors import GitUnavailableError
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.api.deps import Day1Context
from wingman_day1.domain.edit_locks import CHANGE_THE_FLAVOR

Auth = Callable[[User], dict[str, str]]
LARK = "ocp4-prod-lark-site1"
LARK_PATH = f"sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/{LARK}.yaml"
STORAGE = "prod-lark-site1-dell-r760-site1-64c-512gb-20tb"
GOLD = {
    "metadata": {"name": "gold", "version": "1.0.0"},
    "spec": {
        "day1": {
            # lark holds anaf and the storage nodepool's label; its mador is 7, drifted
            "values": {
                "owner_anaf": "56",
                "owner_mador": "8",
                "nodepools": [{}, {"node_labels": {"node-role.kubernetes.io/storage": ""}}],
            },
            "locked_paths": ["owner_anaf", "owner_mador", "nodepools[1].node_labels"],
        }
    },
}
ANAF = f'owner.anaf: flavor gold v1.0.0 locks it to "56"; {CHANGE_THE_FLAVOR}'


async def webhook(
    client: httpx.AsyncClient, support: Any, gitlab: InMemoryGitLab, path: str
) -> None:
    """Tell day1 that ``path``'s project moved, as GitLab's push webhook does."""
    await client.post(
        "/api/webhooks/gitlab",
        json={"project": {"id": await support.project_id(gitlab, path)}},
        headers={"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"},
    )


async def link(client: httpx.AsyncClient, support: Any, gitlab: InMemoryGitLab, header: str) -> str:
    """gold on the specs repo, and lark's file on main with ``header`` on top; lark's text."""
    await support.push(
        gitlab, support.SPECS, branch="main", file="specs/gold.yaml", content=yaml.safe_dump(GOLD)
    )
    await webhook(client, support, gitlab, support.SPECS)
    pid = await support.project_id(gitlab, support.DAY1)
    text = header + gitlab.snapshot(pid, "main")[LARK_PATH]
    await support.push(gitlab, support.DAY1, branch="main", file=LARK_PATH, content=text)
    await webhook(client, support, gitlab, support.DAY1)
    return text


GOLD_HEADER = '# specName: "gold"\n# specVersion: "1.0.0"\n'


async def modify(client: httpx.AsyncClient, headers: dict[str, str], text: str) -> httpx.Response:
    return await client.patch(
        f"/api/day1/clusters/{LARK}",
        json={"updated_yaml": text, "change_summary": "Edit lark"},
        headers=headers,
    )


def problems(response: httpx.Response) -> list[str]:
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR"), (
        response.text
    )
    return response.json()["details"]["problems"]


async def test_an_edit_that_breaks_a_held_lock_is_refused_one_problem_per_lock(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    text = await link(client, support, gitlab, GOLD_HEADER)
    alice = auth(support.ALICE)
    broken = text.replace('anaf: "56"', 'anaf: "57"').replace(
        '  nodeLabels:\n    node-role.kubernetes.io/storage: ""\n', ""
    )
    response = await modify(client, alice, broken)
    assert response.json()["detail"] == "the edit is not valid"
    assert problems(response) == [
        ANAF,
        f"nodepool[1].nodeLabels ({STORAGE}): flavor gold v1.0.0 locks it to "
        f'{{"node-role.kubernetes.io/storage": ""}}; {CHANGE_THE_FLAVOR}',
    ]
    assert (await client.get("/api/day1/approvals", headers=alice)).json() == [], "no MR opened"


async def test_a_lock_already_drifted_blocks_no_unrelated_edit(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    """lark's mador (7) differs from gold's 8: drift from before, which stays drift."""
    text = await link(client, support, gitlab, GOLD_HEADER)
    response = await modify(client, auth(support.ALICE), text.replace("replicas: 3", "replicas: 4"))
    assert response.status_code == 200, response.text


async def test_an_edit_keeps_the_headers_flavor_and_version(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    text = await link(client, support, gitlab, GOLD_HEADER)
    (problem,) = problems(await modify(client, auth(support.ALICE), text.replace(GOLD_HEADER, "")))
    assert problem.startswith("# specName, # specVersion: the header says this cluster follows ")


@pytest.mark.parametrize(
    "header",
    ["", '# specName: "gold"\n', '# specName: "gone"\n# specVersion: "1.0.0"\n'],
    ids=["no flavor", "no version", "a deleted flavor"],
)
async def test_a_cluster_with_no_flavor_at_a_version_is_not_checked(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab, header: str
) -> None:
    text = await link(client, support, gitlab, header)
    response = await modify(client, auth(support.ALICE), text.replace('anaf: "56"', 'anaf: "57"'))
    assert response.status_code == 200, response.text


async def test_a_version_the_specs_history_lacks_refuses_the_edit_and_says_why(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    header = '# specName: "gold"\n# specVersion: "0.9.0"\n'
    text = await link(client, support, gitlab, header)
    response = await modify(client, auth(support.ALICE), text.replace("replicas: 3", "replicas: 4"))
    assert problems(response) == [
        "# specVersion: flavor gold v0.9.0, which the header names, is not in the specs repo's "
        "history, so the values it locks cannot be read and the edit cannot be checked against "
        "them; Sync to flavor first, which records its newest version"
    ]


async def test_a_gitlab_error_reading_the_flavor_is_never_swallowed(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    gitlab: InMemoryGitLab,
    context: Day1Context,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    text = await link(client, support, gitlab, GOLD_HEADER)

    async def unreachable(name: str, version: str) -> None:
        raise GitUnavailableError("GitLab did not answer")

    monkeypatch.setattr(context.specs, "at_version", unreachable)
    response = await modify(client, auth(support.ALICE), text.replace("replicas: 3", "replicas: 4"))
    assert (response.status_code, response.json()["code"]) == (503, "GIT_UNAVAILABLE")


async def test_the_edit_of_a_pending_merge_request_keeps_the_flavors_locks(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    text = await link(client, support, gitlab, GOLD_HEADER)
    opened = await modify(client, auth(support.ALICE), text.replace("replicas: 3", "replicas: 4"))
    assert opened.status_code == 200, opened.text
    mr = opened.json()
    pid = await support.project_id(gitlab, support.DAY1)
    branch = gitlab.snapshot(pid, mr["source_branch"])[LARK_PATH]
    bob = auth(support.BOB)

    async def edit(content: str) -> httpx.Response:
        return await client.put(
            f"/api/day1/approvals/{mr['iid']}",
            json={"files": [{"path": LARK_PATH, "content": content}], "sha": mr["sha"]},
            headers=bob,
        )

    refused = await edit(branch.replace('anaf: "56"', 'anaf: "57"'))
    assert refused.json()["detail"] == f"the edit of {LARK_PATH} is not valid"
    assert problems(refused) == [ANAF]
    allowed = await edit(branch.replace("replicas: 4", "replicas: 5"))
    assert allowed.status_code == 200, allowed.text
