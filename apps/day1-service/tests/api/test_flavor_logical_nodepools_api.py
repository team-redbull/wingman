"""A flavor's logical nodepools over HTTP (ADR-0075): named, across node types, never empty.

The flavor ``solr`` declares two logical nodepools, ``primary`` and
``replicas``. A create spreads ``primary`` over two node types and leaves
``replicas`` at 0: its file has only ``primary``'s NodePools, each
``<InfraEnv>-primary``, none at 0. Drift reads the file by name, so the
empty ``replicas`` is no drift and ``primary``'s lock holds on both node
types. An edit may add NodePools to ``primary`` or ``replicas`` but not a
new logical nodepool, and may remove a NodePool only once it is at 0.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

import httpx
import yaml

from wingman_core.domain.git import RepoPath
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow

Auth = Callable[[User], dict[str, str]]
NAME = "ocp4-prod-falcon-site1"
PATH = f"/api/day1/clusters/{NAME}"
ZONE = "topology.kubernetes.io/zone"
KUBELET = [{"name": "worker-kubeletconfig-reserved"}]
TIER = {"tier": "solr"}
ONE_NODE = "a cluster needs one node at least"


def solr(*pools: dict[str, Any], name: str = "solr") -> dict[str, Any]:
    return {
        "apiVersion": "wingman.io/v1",
        "kind": "ClusterSpec",
        "metadata": {"name": name, "version": "1.0.0"},
        "spec": {
            "day1": {
                "values": {"nodepools": list(pools)},
                "locked_paths": ["nodepools[0].node_labels"],
            },
            "day2": {"addons": []},
        },
    }


SOLR = solr(
    {"name_suffix": "primary", "node_type": "r760-mtl", "node_labels": TIER, "configs": KUBELET},
    {"name_suffix": "replicas", "node_type": "r760-mtl", "configs": KUBELET},
)


def rows(*counts: tuple[str, int]) -> list[dict[str, Any]]:
    return [{"infra_env": infra_env, "replicas": replicas} for infra_env, replicas in counts]


def create(support: Any, *pools: dict[str, Any]) -> dict[str, Any]:
    body = support.create_body(spec_name="solr", spec_version="1.0.0")
    body["variables"]["nodepools"] = list(pools)
    return body


PRIMARY = {
    "node_type": "r760-mtl",
    "zones": rows(
        ("r760-mtl-az1", 2), ("r760-mtl-az2", 1), ("r760-mtl-az3", 0), ("c203-mtl-az1", 1)
    ),
    "configs": KUBELET,
    "node_labels": TIER,
}
REPLICAS = {
    "node_type": "r760-mtl",
    "zones": rows(("r760-mtl-az1", 0), ("r760-mtl-az2", 0), ("r760-mtl-az3", 0)),
    "configs": KUBELET,
}


def problems(response: httpx.Response) -> list[str]:
    assert response.status_code == 422, response.text
    return response.json()["details"]["problems"]


async def push(
    client: httpx.AsyncClient, support: Any, gitlab: InMemoryGitLab, file: str, text: str
) -> None:
    """Commit outside Wingman, then tell it, as GitLab's push webhook does."""
    project = support.SPECS if file.startswith("specs/") else support.DAY1
    await support.push(gitlab, project, branch="main", file=file, content=text)
    await client.post(
        "/api/webhooks/gitlab",
        json={"project": {"id": await support.project_id(gitlab, project)}},
        headers={"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"},
    )


async def created(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    provision: FakeProvisionWorkflow,
    gitlab: InMemoryGitLab,
) -> tuple[str, str]:
    """``solr`` on main, a cluster created from it and merged: its file's path and text."""
    await push(client, support, gitlab, "specs/solr.yaml", yaml.safe_dump(SOLR))
    response = await client.post(
        "/api/day1/clusters", json=create(support, PRIMARY, REPLICAS), headers=auth(support.ALICE)
    )
    assert response.status_code == 202, response.text
    file = await support.provisioned(gitlab, provision.starts[-1])
    project = await support.project_id(gitlab, support.DAY1)
    text = (await gitlab.read_file(project, RepoPath(file), "main")).content
    await push(client, support, gitlab, file, text)  # the merge, as the webhook tells it
    return file, text


async def modify(
    client: httpx.AsyncClient, headers: dict[str, str], edit: Callable[[str], str]
) -> httpx.Response:
    cluster = (await client.get(PATH, headers=headers)).json()
    return await client.patch(
        PATH,
        json={"updated_yaml": edit(cluster["yaml"]), "last_commit_id": cluster["last_commit_id"]},
        headers=headers,
    )


def entry_of(text: str, infra_env: str) -> str:
    """One nodepool entry's lines in a cluster file."""
    found = re.search(rf"  - infraEnvName: {infra_env}\n(?:    .*\n)*", text)
    assert found, infra_env
    return found.group(0)


def nodepool(infra_env: str, name: str, replicas: int, zone: str) -> str:
    return (
        f"  - infraEnvName: {infra_env}\n    name: {name}\n    replicas: {replicas}\n"
        f"    configs:\n      - name: worker-kubeletconfig-reserved\n"
        f'    nodeLabels: {{"tier": "solr", "{ZONE}": "{zone}"}}\n'
    )


# ── The flavor ───────────────────────────────────────────────────────────────


async def test_a_flavors_nodepools_each_need_their_own_name(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    unnamed = solr(
        {"node_type": "r760-mtl", "node_labels": TIER}, {"name_suffix": "a"}, {"name_suffix": "a"}
    )
    assert problems(await client.post("/api/day1/specs", json=unnamed, headers=alice)) == [
        "nodepools[0].name_suffix: a flavor's nodepool needs a name: its NodePools are named "
        "<InfraEnv>-<name> (ADR-0075)",
        "nodepools[2].name_suffix: a is nodepools[1]'s name already; each logical nodepool of a "
        "flavor has its own (ADR-0075)",
    ]
    saved = await client.post("/api/day1/specs", json=SOLR, headers=alice)
    assert saved.status_code == 201, saved.text
    older = (await client.get("/api/day1/specs/agent-standard", headers=alice)).json()
    assert len(older["warnings"]) == 2, "a flavor saved before names loads, and says so"


# ── A create ─────────────────────────────────────────────────────────────────


async def test_a_logical_nodepool_spans_node_types_and_a_row_at_0_writes_no_nodepool(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    provision: FakeProvisionWorkflow,
    gitlab: InMemoryGitLab,
) -> None:
    file, text = await created(client, auth, support, provision, gitlab)
    written = yaml.safe_load(text)["nodepool"]
    assert [(p["infraEnvName"], p["name"], p["replicas"]) for p in written] == [
        ("r760-mtl-az1", "r760-mtl-az1-primary", 2),
        ("r760-mtl-az2", "r760-mtl-az2-primary", 1),
        ("c203-mtl-az1", "c203-mtl-az1-primary", 1),
    ], "replicas at 0 everywhere has no NodePool, nor has primary's az3"
    assert all(p["nodeLabels"]["tier"] == "solr" and p["configs"] == KUBELET for p in written)
    viewer = auth(support.VIEWER)
    drift = (await client.get(f"{PATH}/drift", headers=viewer)).json()
    assert (drift["state"], drift["value_drift"]) == ("in_sync", []), "replicas' none is no drift"

    await push(client, support, gitlab, file, text.replace('"tier": "solr"', '"tier": "x"', 3))
    drift = (await client.get(f"{PATH}/drift", headers=viewer)).json()
    assert [d["nodepool"]["name"] for d in drift["value_drift"]] == [
        "r760-mtl-az1-primary",
        "r760-mtl-az2-primary",
        "c203-mtl-az1-primary",
    ], "primary's lock holds on both node types, by name"


async def test_a_create_adds_no_logical_nodepool_and_keeps_the_flavors_names(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await push(client, support, gitlab, "specs/solr.yaml", yaml.safe_dump(SOLR))
    alice = auth(support.ALICE)
    extra = create(support, PRIMARY, REPLICAS, {**PRIMARY, "name_suffix": "gpu"})
    assert problems(await client.post("/api/day1/clusters/preview", json=extra, headers=alice)) == [
        "nodepools[2]: flavor solr has 2 logical nodepools (primary, replicas); a logical "
        "nodepool comes only from the flavor (ADR-0075)"
    ]
    renamed = create(support, {**PRIMARY, "name_suffix": "main"}, REPLICAS)
    assert problems(
        await client.post("/api/day1/clusters/preview", json=renamed, headers=alice)
    ) == [
        "nodepools[0].name_suffix: 'main' is not 'primary': the flavor names this logical "
        "nodepool, and its NodePools are <InfraEnv>-primary (ADR-0075)"
    ]
    nothing = create(support, REPLICAS)
    (problem,) = problems(
        await client.post("/api/day1/clusters/preview", json=nothing, headers=alice)
    )
    assert ONE_NODE in problem


# ── An edit ──────────────────────────────────────────────────────────────────


async def test_an_edit_adds_nodepools_to_the_flavors_logical_nodepools_only(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    provision: FakeProvisionWorkflow,
    gitlab: InMemoryGitLab,
) -> None:
    await created(client, auth, support, provision, gitlab)
    alice = auth(support.ALICE)

    def adding(block: str) -> Callable[[str], str]:
        def add(text: str) -> str:
            last = entry_of(text, "c203-mtl-az1")
            return text.replace(last, last + block)

        return add

    another_type = nodepool("c203-mtl-az2", "c203-mtl-az2-primary", 1, "az2")
    assert (await modify(client, alice, adding(another_type))).status_code == 200
    raised = nodepool("r760-mtl-az3", "r760-mtl-az3-replicas", 2, "az3")
    assert (await modify(client, alice, adding(raised))).status_code == 200, "from 0"
    gpu = nodepool("r760-mtl-az3", "r760-mtl-az3-gpu", 1, "az3")
    (problem,) = problems(await modify(client, alice, adding(gpu)))
    assert problem.startswith(
        "nodepool[3].name: NodePool r760-mtl-az3-gpu is of no logical nodepool of flavor solr "
        "(primary, replicas): its name ends in -gpu; a logical nodepool comes only from the "
        "flavor (ADR-0075)"
    )

    opened = (await modify(client, alice, adding(another_type))).json()
    pid = await support.project_id(gitlab, support.DAY1)
    path = next(
        p for p in gitlab.snapshot(pid, opened["source_branch"]) if p.endswith(NAME + ".yaml")
    )
    content = gitlab.snapshot(pid, opened["source_branch"])[path]
    review = await client.put(
        f"/api/day1/approvals/{opened['iid']}",
        json={"files": [{"path": path, "content": adding(gpu)(content)}]},
        headers=auth(support.BOB),
    )
    (refused,) = problems(review)
    assert "is of no logical nodepool of flavor solr" in refused, "nor the edit of a pending MR"


async def test_wingman_removes_only_a_nodepool_at_0_and_a_sync_keeps_one(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    provision: FakeProvisionWorkflow,
    gitlab: InMemoryGitLab,
) -> None:
    file, text = await created(client, auth, support, provision, gitlab)
    alice = auth(support.ALICE)
    block = entry_of(text, "c203-mtl-az1")
    (problem,) = problems(await modify(client, alice, lambda t: t.replace(block, "")))
    assert problem.startswith("nodepool[2]: the edit removes NodePool c203-mtl-az1-primary,")
    assert "Wingman deletes only an empty NodePool" in problem

    scaled = text.replace(block, block.replace("replicas: 1", "replicas: 0"))
    drifted = scaled.replace('"tier": "solr"', '"tier": "x"', 1)
    await push(client, support, gitlab, file, drifted)  # scaled to 0, merged; az1 drifted
    plan = (await client.post(f"{PATH}/sync/preview", json={}, headers=alice)).json()
    assert plan["can_sync"] is True, plan
    changed = [line for line in plan["diff"].splitlines() if line[:1] in "+-"]
    assert [line for line in changed if not line.startswith(("+++", "---"))] == [
        '-    nodeLabels: {"tier": "x", "topology.kubernetes.io/zone": "az1"}',
        '+    nodeLabels: {"tier": "solr", "topology.kubernetes.io/zone": "az1"}',
    ], "a sync sets the drifted value only: the NodePool at 0 stays"
    emptied = await modify(client, alice, lambda t: t.replace(entry_of(t, "c203-mtl-az1"), ""))
    assert emptied.status_code == 200, emptied.text
