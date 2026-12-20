"""``/api/day1/configs`` over HTTP: every config, what uses it, and its delete (ADR-0077)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.git import RepoPath
from wingman_core.domain.merge_request import NewMergeRequest
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab

Auth = Callable[[User], dict[str, str]]
URL = "/api/day1/configs"
HUGEPAGES = "mc-files/worker-hugepages-1g.bu"
SWIFT = "tuning/prod-swift-site1/tuned-pinned-irq.yaml"
LARK = "ocp4-prod-lark-site1"
GPU = "specs/agent-gpu.yaml"
WEBHOOK = {"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"}


async def listed(client: httpx.AsyncClient, auth: Auth, support: Any) -> dict[str, Any]:
    response = await client.get(URL, headers=auth(support.ALICE))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["last_commit_id"]
    return {c["path"]: c for c in body["configs"]}


def clusters(row: dict[str, Any]) -> set[str]:
    return {c["name"] for c in row["used_by"]["clusters"]}


async def pushed(
    client: httpx.AsyncClient, gitlab: InMemoryGitLab, support: Any, project: str, **file: str
) -> None:
    """A push outside Wingman, and GitLab's webhook for it: the cached reads see it at once."""
    await support.push(gitlab, project, branch="main", file=file["file"], content=file["content"])
    pid = await support.project_id(gitlab, project)
    await client.post("/api/webhooks/gitlab", json={"project": {"id": pid}}, headers=WEBHOOK)


async def open_policy_naming(client: httpx.AsyncClient, auth: Auth, support: Any) -> int:
    """An open MR whose added lines name the hugepages config: a replacement to it."""
    document = {
        "apiVersion": "wingman.io/v1",
        "kind": "Policy",
        "metadata": {"name": "bigger-pages"},
        "spec": {
            "replace": {
                "machineConfig": {
                    "from": "worker-kubeletconfig-reserved",
                    "to": "worker-hugepages-1g",
                }
            }
        },
    }
    created = await client.post("/api/day1/policies", json=document, headers=auth(support.ALICE))
    assert created.status_code == 201, created.text
    return int(created.json()["iid"])


async def test_every_config_is_listed_with_what_uses_it(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    rows = await listed(client, auth, support)
    unused = rows[HUGEPAGES]
    assert (unused["kind"], unused["name"], unused["state"]) == (
        "machine-config",
        "worker-hugepages-1g",
        "unused",
    )
    assert unused["used_by"] == {
        "clusters": [],
        "flavors": [],
        "merge_requests": [],
        "policies": [],
        "defaults": False,
    }
    assert unused["last_change"]["author"] and unused["last_change"]["at"].endswith("Z")
    assert unused["deleting"] is None

    ring = rows["mc-files/nic-ring-buffer.bu"]
    assert ring["state"] == "used"
    assert {LARK, "ocp4-prod-heron-site1"} <= clusters(ring)
    lark = next(c for c in ring["used_by"]["clusters"] if c["name"] == LARK)
    assert lark["nodepools"] == ["prod-lark-site1-dell-r660-site1-128c-1024gb-5tb"]
    assert (lark["site"], lark["mce"]) == ("site1", "ocp4-prod-mce-site1-a")
    assert {"name": "agent-gpu", "versions": ["1.0.0"]} in ring["used_by"]["flavors"]
    assert ring["used_by"]["policies"] == ["ring-buffer-v1"], "its to"
    assert ring["used_by"]["defaults"] is True

    replaced = rows["mc-files/nic-ring-buffer-v1.bu"]
    assert (replaced["state"], replaced["replaced_by"]) == ("unused", ["ring-buffer-v1"])
    ntp = rows["mc-files/worker-ntp-configuration.bu"]
    assert (ntp["state"], ntp["used_by"]["policies"]) == ("used", ["chrony-to-ntp"])
    assert rows["mc-files/workers-chrony-configuration.bu"]["replaced_by"] == ["chrony-to-ntp"]
    kubevirt = rows["mc-files/kubevirt/kubevirt-worker-tuning.bu"]
    assert clusters(kubevirt) == {"ocp4-prod-kv-site1-az1-a", "ocp4-prod-kv-site1-az1-b"}


async def test_templates_and_tuning_profiles_are_used_as_the_ci_resolves_them(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    rows = await listed(client, auth, support)
    cisco = rows["mc-files/templates/nm-conf-template-cisco.bu"]
    assert (cisco["kind"], cisco["name"]) == ("network-template", "cisco")
    assert clusters(cisco) == {"ocp4-prod-heron-site1"}, "nm-conf-prod-heron-site1-cisco"
    dell_data = rows["mc-files/templates/nm-conf-template-dell-data.bu"]
    assert clusters(dell_data) == {LARK}, "the longest suffix, not -dell"
    generic = rows["mc-files/templates/nm-conf-template.bu"]
    assert {f["name"] for f in generic["used_by"]["flavors"]} == {"agent-gpu", "kv"}
    assert generic["used_by"]["policies"] == ["generic-network"]

    variant = rows["tuning/prod-lark-site1/tuned-network-latency.yaml"]
    assert (variant["kind"], variant["cluster"], variant["state"]) == (
        "tuning-variant",
        "prod-lark-site1",
        "used",
    )
    assert clusters(rows["tuning/tuned-network-latency.yaml"]) == {LARK}, "kept though shadowed"
    left = rows[SWIFT]
    assert (left["state"], left["cluster"], left["name"]) == (
        "orphaned",
        "prod-swift-site1",
        "tuned-pinned-irq",
    )
    assert rows["tuning/tuned-conntrack.yaml"]["state"] == "unused"
    h200 = rows["tuning/performance-gpu-h200.yaml"]
    assert h200["used_by"]["flavors"] == [{"name": "agent-gpu", "versions": ["1.0.0"]}]
    assert "mc-files/legacy/restored-example-config.bu" not in rows, "legacy/ is never listed"


async def test_an_older_flavor_version_a_cluster_is_on_keeps_its_configs(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    pid = await support.project_id(gitlab, support.SPECS)
    gpu = (await gitlab.read_file(pid, RepoPath(GPU), "main")).content
    newer = gpu.replace('version: "1.0.0"', 'version: "1.1.0"').replace(
        "            - tuned-readahead\n", ""
    )
    await pushed(client, gitlab, support, support.SPECS, file=GPU, content=newer)
    rows = await listed(client, auth, support)
    assert rows["tuning/tuned-readahead.yaml"]["state"] == "unused", "only 1.0.0 named it"

    on_older = (
        '# specName: "agent-gpu"\n# specVersion: "1.0.0"\nowner: {merkaz: "1"}\n'
        "mastertag: 4.18.22-x86_64\nnodepool:\n- infraEnvName: dell-r660-site1-128c-1024gb-5tb\n"
        "  replicas: 1\n"
    )
    file = "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/ocp4-prod-older-site1.yaml"
    await pushed(client, gitlab, support, support.DAY1, file=file, content=on_older)
    readahead = (await listed(client, auth, support))["tuning/tuned-readahead.yaml"]
    assert readahead["state"] == "used"
    assert readahead["used_by"]["flavors"] == [{"name": "agent-gpu", "versions": ["1.0.0"]}]
    assert readahead["used_by"]["clusters"] == []


async def test_an_open_merge_request_that_names_a_config_keeps_it(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    iid = await open_policy_naming(client, auth, support)
    row = (await listed(client, auth, support))[HUGEPAGES]
    assert row["state"] == "used"
    [mr] = row["used_by"]["merge_requests"]
    assert (mr["repo"], mr["iid"]) == ("day1", iid)
    assert mr["title"] == "[Wingman/Day1] Create policy bigger-pages"


async def test_a_file_that_does_not_parse_and_a_specs_mr_keep_every_config_they_mention(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    broken = "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/ocp4-prod-broken-site1.yaml"
    text = "nodepool: [\n  - configs: worker-hugepages-1g\n"
    await pushed(client, gitlab, support, support.DAY1, file=broken, content=text)
    flavor = "specs/agent-broken.yaml"
    await pushed(
        client, gitlab, support, support.SPECS, file=flavor, content="tuned-conntrack: [\n"
    )
    await pushed(
        client,
        gitlab,
        support,
        support.DAY1,
        file="policies/broken.yaml",
        content="x: [ tuned-gpu-b200\n",
    )
    pid = await support.project_id(gitlab, support.SPECS)
    await gitlab.create_branch(pid, "draft", "main")
    gpu = (await gitlab.read_file(pid, RepoPath(GPU), "main")).content
    more = gpu.replace(
        "- tuned-readahead", "- tuned-readahead\n            - tuned-sysctl-baseline"
    )
    await support.push(gitlab, support.SPECS, branch="draft", file=GPU, content=more)
    mr = await gitlab.create_merge_request(
        pid, NewMergeRequest(source_branch="draft", target_branch="main", title="A hand edit")
    )
    rows = await listed(client, auth, support)
    hugepages = rows[HUGEPAGES]["used_by"]["clusters"]
    assert hugepages == [
        {
            "name": "ocp4-prod-broken-site1",
            "site": "site1",
            "mce": "ocp4-prod-mce-site1-a",
            "nodepools": [],
        }
    ], "a file that does not parse, by its words"
    conntrack = rows["tuning/tuned-conntrack.yaml"]["used_by"]["flavors"]
    assert conntrack == [{"name": "agent-broken", "versions": []}]
    assert rows["tuning/tuned-gpu-b200.yaml"]["used_by"]["policies"] == ["broken"]
    [named] = rows["tuning/tuned-sysctl-baseline.yaml"]["used_by"]["merge_requests"]
    assert (named["repo"], named["iid"], named["title"]) == ("specs", mr.ref.iid, "A hand edit")


async def test_a_variant_whose_cluster_is_on_its_way_is_not_left_behind(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    await support.open_provision_mr(gitlab, "ocp4-prod-swift-site1")
    assert (await listed(client, auth, support))[SWIFT]["state"] == "unused"


async def test_tuning_legacy_is_not_listed_and_never_deleted(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    """tuning/legacy/ is restored originals, as mc-files/legacy/: not a cluster "legacy"'s variants.

    Read as a cluster's folder, a file there was listed as left by a deleted cluster
    (found in production, 2026-12-20), and Delete was offered for a file in use.
    """
    legacy = "tuning/legacy/tuned-restored.yaml"
    content = (
        "apiVersion: tuned.openshift.io/v1\nkind: Tuned\nmetadata:\n  name: tuned-restored\n"
        "spec:\n  profile: []\n"
    )
    day1 = "gitops-day1/platform-config"
    await pushed(client, gitlab, support, day1, file=legacy, content=content)
    rows = await listed(client, auth, support)
    assert not [path for path in rows if path.startswith("tuning/legacy/")]
    refused = await client.delete(URL, params={"path": legacy}, headers=auth(support.ALICE))
    assert refused.status_code == 404, refused.text


async def test_a_delete_opens_an_mr_another_admin_approves(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    body = (await client.get(URL, headers=alice)).json()
    response = await client.delete(
        URL, params={"path": HUGEPAGES, "last_commit_id": body["last_commit_id"]}, headers=alice
    )
    assert response.status_code == 200, response.text
    mr = response.json()
    assert mr["title"] == f"[Wingman/Day1] Delete config {HUGEPAGES}"
    assert {"wingman", "day1", "delete"} <= set(mr["labels"])
    detail = (await client.get(f"/api/day1/approvals/{mr['iid']}", headers=alice)).json()
    [diff] = detail["diffs"]
    assert (diff["old_path"], diff["deleted_file"]) == (HUGEPAGES, True)

    row = (await listed(client, auth, support))[HUGEPAGES]
    assert row["deleting"]["iid"] == mr["iid"], "the open MR shows instead of Delete"
    again = await client.delete(URL, params={"path": HUGEPAGES}, headers=alice)
    assert again.status_code == 409, again.text
    assert again.json()["code"] == "ALREADY_EXISTS"

    own = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve",
        json={"sha": detail["mr"]["sha"]},
        headers=alice,
    )
    assert own.status_code == 403, "nobody approves their own delete"
    approved = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve",
        json={"sha": detail["mr"]["sha"]},
        headers=auth(support.BOB),
    )
    assert approved.status_code == 200, approved.text
    assert HUGEPAGES not in await listed(client, auth, support)


async def test_a_variant_left_by_a_deleted_cluster_is_deleted_the_same_way(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    response = await client.delete(URL, params={"path": SWIFT}, headers=auth(support.ALICE))
    assert response.status_code == 200, response.text
    assert response.json()["title"] == f"[Wingman/Day1] Delete config {SWIFT}"


async def test_a_delete_is_refused_when_something_names_the_file_by_then(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    read = (await client.get(URL, headers=alice)).json()
    assert {c["path"]: c for c in read["configs"]}[HUGEPAGES]["state"] == "unused"
    iid = await open_policy_naming(client, auth, support)
    response = await client.delete(
        URL, params={"path": HUGEPAGES, "last_commit_id": read["last_commit_id"]}, headers=alice
    )
    assert response.status_code == 409, response.text
    problem = response.json()
    assert problem["code"] == "CONFIG_IN_USE"
    assert problem["details"]["problems"] == [
        f"open merge request !{iid} in the day1 repo: [Wingman/Day1] Create policy bigger-pages"
    ]
    used = await client.delete(URL, params={"path": "mc-files/nic-ring-buffer.bu"}, headers=alice)
    assert used.status_code == 409 and used.json()["code"] == "CONFIG_IN_USE"
    assert (
        "the nodepool defaults (every new nodepool starts with it)"
        in (used.json()["details"]["problems"])
    )


async def test_a_delete_is_refused_for_no_config_and_for_a_file_moved_since_its_read(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    alice = auth(support.ALICE)
    for path in ("mc-files/legacy/restored-example-config.bu", "policies/chrony-to-ntp.yaml"):
        missing = await client.delete(URL, params={"path": path}, headers=alice)
        assert missing.status_code == 404, (path, missing.text)
    commit = (await client.get(URL, headers=alice)).json()["last_commit_id"]
    pid = await support.project_id(gitlab, support.DAY1)
    text = (await gitlab.read_file(pid, RepoPath(HUGEPAGES), "main")).content
    await support.push(
        gitlab, support.DAY1, branch="main", file=HUGEPAGES, content=text + "# edited\n"
    )
    stale = await client.delete(
        URL, params={"path": HUGEPAGES, "last_commit_id": commit}, headers=alice
    )
    assert stale.status_code == 409, stale.text
    assert stale.json()["code"] == "REVISION_CONFLICT"


async def test_a_viewer_reads_and_deletes_no_config(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    viewer = auth(support.VIEWER)
    assert (await client.get(URL, headers=viewer)).status_code == 403
    deleted = await client.delete(URL, params={"path": HUGEPAGES}, headers=viewer)
    assert deleted.status_code == 403
