"""The walks ``day1_live_e2e.py`` runs over day1's HTTP API (its docstring's step 2).

:func:`flow` walks a cluster's life (create through provision-cluster, edit,
approve, delete); :func:`flavor_flow` imports two hand-written clusters into
a flavor and syncs them (ADR-0037). Both check each answer as they go and stop
the run at the first that is wrong. ``day1_live_e2e.py`` makes the projects,
starts day1 and calls them.
"""

from __future__ import annotations

import asyncio
import base64
from urllib.parse import quote

import httpx

SITE, MCE = "site1", "ocp4-prod-mce-site1-a"
CLUSTER = "ocp4-prod-falcon-site1"
CLUSTER_PATH = f"sites/{SITE}/mces/{MCE}/hostedClusters/{CLUSTER}.yaml"
# Throwaway secrets for the day1 process this script starts and stops.
DEV_SECRET = "e2e-dev-login-secret-0123456789abcdef"  # noqa: S105
JWT_SECRET = "e2e-jwt-secret-0123456789abcdef-0123456789"  # noqa: S105
HOOK_SECRET = "e2e-webhook-secret-0123456789"  # noqa: S105


def step(text: str) -> None:
    """Print the heading of the next step."""
    print(f"\n== {text}", flush=True)


def check(condition: object, text: str) -> None:
    """Stop the run with ``text`` unless ``condition`` holds."""
    if not condition:
        raise SystemExit(f"FAILED: {text}")
    print(f"   ok  {text}", flush=True)


async def login(api: httpx.AsyncClient, username: str) -> dict[str, str]:
    """Dev-login ``username`` as an admin; return the auth header."""
    response = await api.post(
        "/api/auth/dev-login", json={"username": username, "role": "admin", "secret": DEV_SECRET}
    )
    response.raise_for_status()
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


async def approve(api: httpx.AsyncClient, iid: int, approver: dict[str, str]) -> dict[str, object]:
    """Approve MR ``iid`` at the sha its detail shows, and check it merged."""
    detail = (await api.get(f"/api/day1/approvals/{iid}", headers=approver)).json()
    merged = await api.post(
        f"/api/day1/approvals/{iid}/approve", json={"sha": detail["mr"]["sha"]}, headers=approver
    )
    check(
        merged.status_code == 200,
        f"!{iid} approved and merged ({merged.status_code} {merged.text[:200]})",
    )
    return merged.json()


async def flow(api: httpx.AsyncClient, admin: httpx.AsyncClient, paths: dict[str, str]) -> str:  # noqa: PLR0915 - baseline: a scripted walk, step by step
    """Walk the cluster's life (module docstring, step 2); return the merged cluster file."""
    alice, bob = await login(api, "alice"), await login(api, "bob")

    step("read the repo")
    sites = (await api.get("/api/day1/sites", headers=alice)).json()
    check(sites == ["site1", "site2"], f"sites {sites}")
    mces = (await api.get("/api/day1/mces", headers=alice)).json()
    prod = next(m for m in mces if m["name"] == MCE)
    check(
        prod["default_mastertag"] == "4.16.27-x86_64",
        f"{MCE} default mastertag {prod['default_mastertag']}",
    )
    check(prod["hub_version"] == "4.16.27-x86_64", f"{MCE} hub version {prod['hub_version']}")
    offered = (await api.get(f"/api/day1/mces/{MCE}/openshift-versions", headers=alice)).json()
    check(
        offered["versions"] == ["4.18.56", "4.17.58", "4.16.55"] and not offered["problems"],
        f"{MCE} offers {offered}",
    )
    clusters = (await api.get("/api/day1/clusters", headers=alice)).json()
    flagged = [c["name"] for c in clusters if not c["naming"]["follows_convention"]]
    check(len(clusters) == 14, f"{len(clusters)} clusters listed; off-convention: {flagged}")

    step("create from agent-standard")
    body = {
        "name": CLUSTER,
        "site": SITE,
        "mce": MCE,
        "spec_name": "agent-standard",
        "spec_version": "1.0.0",
        "variables": {
            "owner_merkaz": "1234",
            "owner_anaf": "56",
            "owner_mador": "7",
            "openshift_release_version": "4.18.56-x86_64",
            "nodepools": [
                {
                    "infra_env": "dell-r660-site1-128c-1024gb-5tb",
                    "replicas": 2,
                    "configs": [{"name": "worker-kubeletconfig-reserved"}],
                },
                {
                    "infra_env": "hp-gen11-site1-64c",
                    "replicas": 1,
                    "configs": [{"name": "nic-ring-buffer"}],
                },
            ],
        },
        "addon_overrides": {"redbull/cluster-roles": {"extraRoles": ["viewer"]}},
    }
    preview = await api.post("/api/day1/clusters/preview", json=body, headers=alice)
    created = await api.post("/api/day1/clusters", json=body, headers=alice)
    check(created.status_code == 202, f"provision-cluster started ({created.text[:200]})")
    print(f"   {created.json()['workflow_id']}  status={created.json()['status']}")

    step("the workflow's merge request, merged in GitLab")
    repo, branch = f"/projects/{quote(paths['day1'], safe='')}", f"provision-cluster/{CLUSTER}"
    allocated = preview.json()["yaml"] + '\nvlanId: 412\ndhcp_values:\n  network: "10.20.99.0"\n'
    action = {"action": "create", "file_path": CLUSTER_PATH, "content": allocated}
    commit = {
        "branch": branch,
        "start_branch": "main",
        "commit_message": branch,
        "actions": [action],
    }
    (await admin.post(f"{repo}/repository/commits", json=commit)).raise_for_status()
    new = {"source_branch": branch, "target_branch": "main", "title": f"Provision {CLUSTER}"}
    opened = (await admin.post(f"{repo}/merge_requests", json=new)).raise_for_status().json()
    for _ in range(20):  # GitLab computes mergeability in the background
        merged = await admin.put(f"{repo}/merge_requests/{opened['iid']}/merge")
        if merged.status_code == 200:
            break
        await asyncio.sleep(1)
    check(merged.status_code == 200, f"the workflow's MR merged ({merged.status_code})")
    hook = {"X-Gitlab-Token": HOOK_SECRET, "X-Gitlab-Event": "Push Hook"}
    await api.post(
        "/api/webhooks/gitlab", json={"project": {"id": opened["project_id"]}}, headers=hook
    )

    step("the merged cluster")
    detail = (await api.get(f"/api/day1/clusters/{CLUSTER}", headers=alice)).json()
    check(
        detail["values"]["network"]["vlan_id"] == 412,
        f"VLAN from the file: {detail['values']['network']}",
    )
    check(
        detail["metadata"]["requested_addons"][0]["override_values"] == {"extraRoles": ["viewer"]},
        "addon overrides kept",
    )
    check(
        detail["hosted_cluster"]["name"] == "ocp4-prod-falcon-site1",
        f"HostedCluster {detail['hosted_cluster']}",
    )
    history = (await api.get(f"/api/day1/clusters/{CLUSTER}/history", headers=alice)).json()
    print("   history:", [(c["short_sha"], c["author"], c["message"][:40]) for c in history])

    step("edit")
    edited_yaml = detail["yaml"].replace("replicas: 1", "replicas: 3")
    edited = await api.patch(
        f"/api/day1/clusters/{CLUSTER}",
        json={
            "updated_yaml": edited_yaml,
            "change_summary": "Scale hp pool to 3",
            "last_commit_id": detail["last_commit_id"],
        },
        headers=alice,
    )
    check(edited.status_code == 200, f"modify MR opened ({edited.status_code} {edited.text[:200]})")
    mr = edited.json()
    file_url = f"{repo}/repository/files/{quote(CLUSTER_PATH, safe='')}"
    raw = await admin.get(file_url, params={"ref": mr["source_branch"]})
    content = base64.b64decode(raw.json()["content"]).decode() + "# refreshed by CI\n"
    ci = {"branch": mr["source_branch"], "content": content, "commit_message": "CI refresh"}
    (await admin.put(file_url, json=ci)).raise_for_status()
    stale = await api.post(
        f"/api/day1/approvals/{mr['iid']}/approve", json={"sha": mr["sha"]}, headers=bob
    )
    check(stale.status_code == 409, f"approving a head CI moved is refused ({stale.status_code})")
    own = await api.get(f"/api/day1/approvals/{mr['iid']}", headers=alice)
    sha = {"sha": own.json()["mr"]["sha"]}
    refused = await api.post(f"/api/day1/approvals/{mr['iid']}/approve", json=sha, headers=alice)
    check(refused.status_code == 403, f"the requester cannot approve ({refused.status_code})")
    await approve(api, mr["iid"], bob)
    await asyncio.sleep(1)
    final = (await api.get(f"/api/day1/clusters/{CLUSTER}", headers=alice)).json()
    check(final["values"]["nodepools"][1]["replicas"] == 3, "the edit is on main")

    step("delete")
    deleted = await api.delete(
        f"/api/day1/clusters/{CLUSTER}",
        params={"last_commit_id": final["last_commit_id"]},
        headers=alice,
    )
    check(deleted.status_code == 200, f"delete MR opened: {deleted.json().get('title')}")
    await approve(api, deleted.json()["iid"], bob)
    await asyncio.sleep(1)
    gone = await api.get(f"/api/day1/clusters/{CLUSTER}", headers=alice)
    check(
        gone.status_code == 404, f"the cluster is gone after the delete merges ({gone.status_code})"
    )
    audit = (await api.get("/api/day1/audit/merge-requests", headers=alice)).json()
    print(
        "   audit:", [(m["repo"], m["iid"], m["state"], m["author"]["username"]) for m in audit[:4]]
    )
    return final["yaml"]


HOSTED = f"sites/{SITE}/mces/{MCE}/hostedClusters"
LARK, HERON, HERZI = "ocp4-prod-lark-site1", "ocp4-prod-heron-site1", "ocp4-prod-herzi-site1"
FLAVOR = "agent-baseline"
CI_MARKER = "# === Added by CI ==="


async def read_main(admin: httpx.AsyncClient, project: str, path: str) -> str:
    """A file's text on main, read straight from GitLab."""
    raw = await admin.get(
        f"/projects/{quote(project, safe='')}/repository/files/{quote(path, safe='')}/raw",
        params={"ref": "main"},
    )
    raw.raise_for_status()
    return raw.text


async def push_main(admin: httpx.AsyncClient, project: str, path: str, content: str) -> None:
    """Commit ``content`` to ``path`` on main as a person would, outside Wingman."""
    pushed = await admin.put(
        f"/projects/{quote(project, safe='')}/repository/files/{quote(path, safe='')}",
        json={"branch": "main", "content": content, "commit_message": f"edit {path} by hand"},
    )
    pushed.raise_for_status()


async def flavor_flow(  # noqa: PLR0915 - baseline: a scripted walk, step by step
    api: httpx.AsyncClient, admin: httpx.AsyncClient, paths: dict[str, str]
) -> None:
    """Import two hand-written clusters into a flavor, then sync one (ADR-0037)."""
    alice, bob = await login(api, "alice"), await login(api, "bob")
    day1 = paths["day1"]
    lark_path, heron_path = f"{HOSTED}/{LARK}.yaml", f"{HOSTED}/{HERON}.yaml"
    lark_before = await read_main(admin, day1, lark_path)
    heron_before = await read_main(admin, day1, heron_path)

    step(f"import {LARK} and {HERON} into {FLAVOR}")
    preview = await api.post(
        f"/api/day1/specs/{FLAVOR}/import/preview",
        json={"clusters": [{"name": LARK}, {"name": HERON}]},
        headers=alice,
    )
    check(
        preview.status_code == 200, f"import preview ({preview.status_code} {preview.text[:200]})"
    )
    shown = preview.json()
    check(
        [c["status"] for c in shown["clusters"]] == ["ready", "ready"],
        "both are ready to join the flavor",
    )
    imported = await api.post(
        f"/api/day1/specs/{FLAVOR}/import",
        json={
            "spec_version": shown["spec_version"],
            "clusters": [
                {k: c[k] for k in ("name", "site", "mce", "last_commit_id")}
                for c in shown["clusters"]
            ],
        },
        headers=alice,
    )
    check(imported.status_code == 201, f"import MRs opened ({imported.status_code})")
    result = imported.json()
    check(
        [m["name"] for m in result["merge_requests"]] == [LARK, HERON] and result["failed"] == [],
        "one import MR per cluster (ADR-0044)",
    )
    for opened in result["merge_requests"]:
        print(f"   {opened['merge_request']['title']}")
        await approve(api, opened["merge_request"]["iid"], bob)
    await asyncio.sleep(1)
    header = f'# specName: "{FLAVOR}"\n# specVersion: "1.0.0"\n'
    check(
        await read_main(admin, day1, lark_path) == header + lark_before
        and await read_main(admin, day1, heron_path) == header + heron_before,
        "the import wrote only the header: every other byte of both files is as it was",
    )
    drift = (await api.get(f"/api/day1/clusters/{LARK}/drift", headers=alice)).json()
    check(
        [d["file_key"] for d in drift["value_drift"]]
        == ["nodepool[0].configs", "nodepool[1].configs"],
        f"{LARK} drifts on both nodepools' configs (state {drift['state']})",
    )

    step(f"sync {LARK}, after someone else changed another file")
    sync = await api.post(f"/api/day1/clusters/{LARK}/sync/preview", json={}, headers=alice)
    check(sync.status_code == 200, f"sync preview ({sync.status_code} {sync.text[:200]})")
    plan = sync.json()
    check(plan["can_sync"] and len(plan["removals"]) == 2, f"removals {plan['removals']}")
    herzi_path = f"{HOSTED}/{HERZI}.yaml"
    await push_main(admin, day1, herzi_path, await read_main(admin, day1, herzi_path) + "# x\n")
    body: dict[str, object] = {
        "last_commit_id": plan["last_commit_id"],
        "spec_version": plan["spec_version"],
    }
    unconfirmed = await api.post(f"/api/day1/clusters/{LARK}/sync", json=body, headers=alice)
    check(unconfirmed.status_code == 422, "a sync that does not confirm its removals is refused")
    body["confirm_removals"] = [
        {"nodepool": r["nodepool"]["index"], "name": r["name"]} for r in plan["removals"]
    ]
    synced = await api.post(f"/api/day1/clusters/{LARK}/sync", json=body, headers=alice)
    check(
        synced.status_code == 201,
        f"GitLab takes the preview's older commit as the guard ({synced.status_code} "
        f"{synced.text[:200]})",
    )
    print(f"   {synced.json()['title']}")
    await approve(api, synced.json()["iid"], bob)
    await asyncio.sleep(1)
    after = await read_main(admin, day1, lark_path)
    check(
        after.split(CI_MARKER)[1] == lark_before.split(CI_MARKER)[1]
        and "vlanId: 1412" in after
        and "restored-example-config  #" not in after,
        "the sync changed the configs and left vlanId and the CI block as they were",
    )
    detail = (await api.get(f"/api/day1/clusters/{LARK}", headers=alice)).json()
    check(
        [p["configs"] for p in detail["values"]["nodepools"]]
        == [
            ["nm-conf-prod-lark-site1-dell", "nic-ring-buffer", "workers-chrony-configuration"],
            [
                "nm-conf-prod-lark-site1-dell-data",
                "workers-chrony-configuration",
                "nic-ring-buffer",
            ],
        ],
        "each nodepool now holds exactly the flavor's configs",
    )
    drift = (await api.get(f"/api/day1/clusters/{LARK}/drift", headers=alice)).json()
    check(drift["value_drift"] == [], f"no locked value differs now (state {drift['state']})")

    step(f"a sync of {HERON} whose file moved after the preview")
    hardware = {
        "hardware": [{"nodepool": 0, "hardware": "dell"}, {"nodepool": 1, "hardware": "dell"}]
    }
    heron = await api.post(f"/api/day1/clusters/{HERON}/sync/preview", json=hardware, headers=alice)
    check(
        heron.status_code == 200 and heron.json()["can_sync"], "heron syncs once hardware is chosen"
    )
    plan = heron.json()
    await push_main(admin, day1, heron_path, await read_main(admin, day1, heron_path) + "# y\n")
    moved = await api.post(
        f"/api/day1/clusters/{HERON}/sync",
        json={
            **hardware,
            "last_commit_id": plan["last_commit_id"],
            "spec_version": plan["spec_version"],
            "confirm_removals": [
                {"nodepool": r["nodepool"]["index"], "name": r["name"]} for r in plan["removals"]
            ],
        },
        headers=alice,
    )
    check(
        moved.status_code == 409 and moved.json()["code"] == "REVISION_CONFLICT",
        f"the moved file is refused ({moved.status_code})",
    )
