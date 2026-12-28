"""``GET /api/day1/mce-values``: what a new MCE's ``values.yaml`` can start from (ADR-0082)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.git import FileChange, RepoPath
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab

Auth = Callable[[User], dict[str, str]]
URL = "/api/day1/mce-values"
SITE1_A = "ocp4-prod-mce-site1-a"
SITE1_B = "ocp4-prod-mce-site1-b"


def path(mce: str) -> RepoPath:
    return RepoPath(f"sites/site1/mces/{mce}/values.yaml")


async def commit(gitlab: InMemoryGitLab, support: Any, mce: str, content: str | None) -> None:
    """Replace the MCE's file on main, or remove it with ``None``."""
    pid = await support.project_id(gitlab, support.DAY1)
    head = (await gitlab.read_file(pid, path(mce), "main")).last_commit_id
    change = (
        FileChange.delete(path(mce), last_commit_id=head)
        if content is None
        else FileChange.update(path(mce), content, last_commit_id=head)
    )
    await gitlab.commit(pid, branch="main", message=f"change {mce}", changes=[change])


async def read(client: httpx.AsyncClient, auth: Auth, support: Any) -> dict[str, Any]:
    response = await client.get(URL, headers=auth(support.ALICE))
    assert response.status_code == 200, response.text
    return {row["mce"]: row for row in response.json()}


async def test_every_customer_mce_says_what_it_sets_and_no_seed_does(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    files = await read(client, auth, support)
    mces = (await client.get("/api/day1/mces", headers=auth(support.ALICE))).json()
    assert set(files) == {m["name"] for m in mces if m["kind"] == "mce"}
    assert any(m["kind"] == "seed" for m in mces)
    row = files[SITE1_A]
    assert (row["site"], row["problem"]) == ("site1", None)
    assert row["values"]["mastertag"] == "4.16.27-x86_64"
    assert row["values"]["certificate"] == {"mceName": SITE1_A}


async def test_a_broken_file_is_its_own_problem_and_a_missing_one_sets_nothing(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await commit(gitlab, support, SITE1_A, "a: 1\na: 2\n")
    await commit(gitlab, support, SITE1_B, None)
    files = await read(client, auth, support)
    assert files[SITE1_A]["values"] == {}
    assert files[SITE1_A]["problem"].startswith(f"{path(SITE1_A)}: duplicate key 'a'")
    assert files[SITE1_B] == {"site": "site1", "mce": SITE1_B, "values": {}, "problem": None}
    assert files["ocp4-prep-mce-site1-a"]["values"]


async def test_it_is_an_admins(client: httpx.AsyncClient, auth: Auth, support: Any) -> None:
    response = await client.get(URL, headers=auth(support.VIEWER))
    assert (response.status_code, response.json()["code"]) == (403, "FORBIDDEN")
    assert (await client.get(URL)).status_code == 401
