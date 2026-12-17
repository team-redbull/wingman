"""``GET /api/day1/clusters/{name}/flavor-addons``: what a cluster's flavor lists (ADR-0075, 9).

Day2 refuses to remove an add-on this lists, and refuses when ``addons`` is
``null``: the answer must say "none" only for a cluster that follows no flavor.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx
import yaml

from wingman_core.domain.git import RepoPath
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab

Auth = Callable[[User], dict[str, str]]
HOSTED = "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters"
LARK = "ocp4-prod-lark-site1"
KV = "ocp4-prod-kv-site1-az1-a"


async def moved(client: httpx.AsyncClient, project_id: int) -> None:
    """Tell day1 a project's main moved, as GitLab's push webhook does."""
    await client.post(
        "/api/webhooks/gitlab",
        json={"project": {"id": project_id}},
        headers={"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"},
    )


async def with_header(
    client: httpx.AsyncClient, support: Any, gitlab: InMemoryGitLab, header: str
) -> None:
    """Put ``header`` above lark's file on main."""
    pid = await support.project_id(gitlab, support.DAY1)
    path = f"{HOSTED}/{LARK}.yaml"
    current = await gitlab.read_file(pid, RepoPath(path), "main")
    await support.push(
        gitlab, support.DAY1, branch="main", file=path, content=f"{header}\n{current.content}"
    )
    await moved(client, pid)


async def read(client: httpx.AsyncClient, auth: Auth, user: User, name: str = LARK) -> Any:
    response = await client.get(f"/api/day1/clusters/{name}/flavor-addons", headers=auth(user))
    assert response.status_code == 200, response.text
    return response.json()


async def test_a_cluster_that_follows_no_flavor_has_no_flavor_addons(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    assert await read(client, auth, support.ALICE) == {
        "cluster": LARK,
        "flavor": None,
        "version": None,
        "addons": [],
        "error": None,
    }


async def test_the_flavor_addons_are_those_of_the_version_the_header_names(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await with_header(
        client, support, gitlab, '# specName: "agent-baseline"\n# specVersion: "1.0.0"'
    )
    # A newer version that drops the add-on: the cluster is still on 1.0.0 (ADR-0044).
    specs = await support.project_id(gitlab, support.SPECS)
    file = RepoPath("specs/agent-baseline.yaml")
    newer = yaml.safe_load((await gitlab.read_file(specs, file, "main")).content)
    newer["metadata"]["version"] = "2.0.0"
    newer["spec"]["day2"]["addons"] = []
    await support.push(
        gitlab, support.SPECS, branch="main", file=str(file), content=yaml.safe_dump(newer)
    )
    await moved(client, specs)
    newest = await client.get("/api/day1/specs/agent-baseline", headers=auth(support.ALICE))
    assert newest.json()["metadata"]["version"] == "2.0.0"

    found = await read(client, auth, support.VIEWER)

    assert found == {
        "cluster": LARK,
        "flavor": "agent-baseline",
        "version": "1.0.0",
        "addons": [{"team": "redbull", "name": "cluster-roles", "version": "main"}],
        "error": None,
    }


async def test_a_version_history_lacks_leaves_the_addons_unknown_not_empty(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await with_header(
        client, support, gitlab, '# specName: "agent-baseline"\n# specVersion: "9.9.9"'
    )
    found = await read(client, auth, support.ALICE)
    assert (found["flavor"], found["version"], found["addons"]) == ("agent-baseline", "9.9.9", None)
    assert "v9.9.9" in found["error"]


async def test_a_header_with_no_version_leaves_the_addons_unknown(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await with_header(client, support, gitlab, '# specName: "agent-baseline"')
    found = await read(client, auth, support.ALICE)
    assert (found["flavor"], found["version"], found["addons"]) == ("agent-baseline", None, None)
    assert "no version" in found["error"]


async def test_a_flavor_that_is_gone_leaves_the_addons_unknown(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await with_header(client, support, gitlab, '# specName: "retired"\n# specVersion: "1.0.0"')
    found = await read(client, auth, support.ALICE)
    assert (found["flavor"], found["addons"]) == ("retired", None)


async def test_who_may_read_it(client: httpx.AsyncClient, auth: Auth, support: Any) -> None:
    path = "/api/day1/clusters/{}/flavor-addons"
    assert (await client.get(path.format(LARK))).status_code == 401
    missing = await client.get(path.format("ocp4-prod-nope-site1"), headers=auth(support.ALICE))
    assert missing.status_code == 404
    # A viewer never knows of a KV cluster (ADR-0067): the missing cluster's 404; an admin reads it.
    assert (await client.get(path.format(KV), headers=auth(support.VIEWER))).status_code == 404
    assert (await read(client, auth, support.ALICE, KV))["flavor"] is None
