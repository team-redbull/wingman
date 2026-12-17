"""Logical nodepools over HTTP (ADR-0072, 0075): a flavor's node type, a create per zone, drift.

A flavor presets a node type; a create sends the nodepool's zones, each with
its replicas, and day1 writes one NodePool per zone above 0 with the same
config (a zone at 0 writes none, ADR-0075). The file then measures against
the flavor by its logical nodepools: no drift while every NodePool holds the
lock, one NodePool's difference when one does not.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx
import yaml

from wingman_core.domain.git import RepoPath
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.testing.fixtures import default_fixture_root
from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow

Auth = Callable[[User], dict[str, str]]
AZ = ["r760-mtl-az1", "r760-mtl-az2", "r760-mtl-az3"]
KUBELET = [{"name": "worker-kubeletconfig-reserved"}]
NAME = "ocp4-prod-falcon-site1"
ZONE = "topology.kubernetes.io/zone"
TEMPLATE = (default_fixture_root() / "wingman/cluster-specs/cluster-template.j2").read_text()


def flavor(pool: dict[str, Any], *locked: str, name: str = "agent-zoned") -> dict[str, Any]:
    return {
        "apiVersion": "wingman.io/v1",
        "kind": "ClusterSpec",
        "metadata": {"name": name, "version": "1.0.0"},
        "spec": {
            "day1": {
                "values": {"nodepools": [{"name_suffix": "gpu", **pool}]},
                "locked_paths": list(locked),
            },
            "day2": {"addons": []},
        },
    }


def zoned(support: Any, *replicas: int, spec: str = "agent-zoned", **more: Any) -> dict[str, Any]:
    body = support.create_body(spec_name=spec, spec_version="1.0.0")
    zones = [{"infra_env": z, "replicas": r} for z, r in zip(AZ, replicas, strict=False)]
    pool = {"node_type": "r760-mtl", "zones": zones, "configs": KUBELET, **more}
    body["variables"]["nodepools"] = [pool]
    return body


def problems(response: httpx.Response) -> list[str]:
    assert response.status_code == 422, response.text
    return response.json()["details"]["problems"]


async def push(
    client: httpx.AsyncClient, support: Any, gitlab: InMemoryGitLab, file: str, text: str
) -> None:
    """Commit outside Wingman, then tell it, as GitLab's push webhook does."""
    project = support.SPECS if file.startswith("specs/") or file.endswith(".j2") else support.DAY1
    await support.push(gitlab, project, branch="main", file=file, content=text)
    await client.post(
        "/api/webhooks/gitlab",
        json={"project": {"id": await support.project_id(gitlab, project)}},
        headers={"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"},
    )


async def test_a_flavor_presets_a_node_type_and_never_its_zones(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    saved = await client.post(
        "/api/day1/specs", json=flavor({"node_type": "r760-mtl"}), headers=alice
    )
    assert saved.status_code == 201, saved.text
    zones = flavor({"node_type": "r760-mtl", "zones": [{"infra_env": AZ[0]}]}, name="agent-z")
    assert problems(await client.post("/api/day1/specs", json=zones, headers=alice)) == [
        "nodepools[0].zones: a flavor presets the node type; its zones are the MCE's, given at "
        "create"
    ]


async def test_a_create_writes_one_nodepool_per_zone_with_one_config_and_each_zones_replicas(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    provision: FakeProvisionWorkflow,
    gitlab: InMemoryGitLab,
) -> None:
    alice = auth(support.ALICE)
    stored = flavor({"node_type": "r760-mtl", "configs": KUBELET}, "nodepools[0].configs")
    await push(client, support, gitlab, "specs/agent-zoned.yaml", yaml.safe_dump(stored))
    body = zoned(support, 2, 0, 1, node_labels={"tier": "gpu"})  # named gpu by the flavor
    created = await client.post("/api/day1/clusters", json=body, headers=alice)
    assert created.status_code == 202, created.text
    written = yaml.safe_load(provision.starts[-1]["content"])["nodepool"]
    assert [(p["infraEnvName"], p["name"], p["replicas"]) for p in written] == [
        (AZ[0], f"{AZ[0]}-gpu", 2),
        (AZ[2], f"{AZ[2]}-gpu", 1),
    ], "az2 at 0 writes no NodePool (ADR-0075)"
    assert [p["nodeLabels"] for p in written] == [
        {"tier": "gpu", ZONE: zone} for zone in ("az1", "az3")
    ], "one configuration, each NodePool labelling its Nodes with its own zone"
    assert all(p["configs"] == KUBELET for p in written)
    assert not any("zones" in p or "node_type" in p for p in written)

    file = await support.provisioned(gitlab, provision.starts[-1])
    text = (
        await gitlab.read_file(
            await support.project_id(gitlab, support.DAY1), RepoPath(file), "main"
        )
    ).content
    await push(client, support, gitlab, file, text)  # the merge, as the webhook tells it
    viewer = auth(support.VIEWER)
    drift = (await client.get(f"/api/day1/clusters/{NAME}/drift", headers=viewer)).json()
    assert (drift["state"], drift["value_drift"]) == ("in_sync", []), "two zones, one lock"

    edited = text.replace("worker-kubeletconfig-reserved", "nic-ring-buffer", 1)
    await push(client, support, gitlab, file, edited)
    drift = (await client.get(f"/api/day1/clusters/{NAME}/drift", headers=viewer)).json()
    assert [(d["file_key"], d["nodepool"]["name"]) for d in drift["value_drift"]] == [
        ("nodepool[0].configs", f"{AZ[0]}-gpu"),
    ], "the NodePool that left the lock, by its name"
    preview = await client.post(f"/api/day1/clusters/{NAME}/sync/preview", json={}, headers=alice)
    assert preview.status_code == 200, preview.text
    assert preview.json()["can_sync"] is True


async def test_a_flavors_replicas_never_hold_a_zone_and_a_zone_set_cluster_needs_a_replica(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    """An older flavor's locked replicas are only a starting number (ADR-0040, 2026-12-03)."""
    alice = auth(support.ALICE)
    stored = flavor({"node_type": "r760-mtl", "replicas": 3}, "nodepools[0].replicas")
    await push(client, support, gitlab, "specs/agent-zoned.yaml", yaml.safe_dump(stored))
    uneven = zoned(support, 3, 2, 0)
    preview = await client.post("/api/day1/clusters/preview", json=uneven, headers=alice)
    assert preview.status_code == 200, preview.text
    written = yaml.safe_load(preview.json()["yaml"])["nodepool"]
    assert [p["replicas"] for p in written] == [3, 2], "each zone as set, the one at 0 none"
    none = zoned(support, 0, 0, 0, spec="agent-standard")
    assert problems(await client.post("/api/day1/clusters/preview", json=none, headers=alice)) == [
        "nodepools: every nodepool is at 0 nodes; a row at 0 writes no NodePool, and a cluster "
        "needs one node at least"
    ]


async def test_a_template_that_drops_a_zero_creates_as_written_since_no_zero_is_written(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    """3.70.0 refused such a template (a zone at 0 would get its 2); a 0 writes nothing now."""
    old = TEMPLATE.replace(
        "replicas: {{ np.replicas | default(2) }}", "replicas: {{ np.replicas | default(2, true) }}"
    )
    assert old != TEMPLATE
    await push(client, support, gitlab, "cluster-template.j2", old)
    stored = flavor({"node_type": "r760-mtl"})
    await push(client, support, gitlab, "specs/agent-zoned.yaml", yaml.safe_dump(stored))
    alice = auth(support.ALICE)
    preview = await client.post(
        "/api/day1/clusters/preview", json=zoned(support, 2, 0, 1), headers=alice
    )
    assert preview.status_code == 200, preview.text
    written = yaml.safe_load(preview.json()["yaml"])["nodepool"]
    assert [(p["infraEnvName"], p["replicas"]) for p in written] == [(AZ[0], 2), (AZ[2], 1)]


async def test_a_create_writes_the_unzoned_row_only_when_it_gets_nodes(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    """``c300-mtl`` (037e7a8) is a row of node type c300-mtl, a NodePool with no zone label when
    it gets nodes; ``c300-kv32`` is refused as create-vm refuses it (ADR-0072, 2026-12-17)."""
    alice = auth(support.ALICE)

    async def preview(unzoned: int) -> httpx.Response:
        body = zoned(support, 1, spec="agent-standard")
        zones = [{"infra_env": "c300-mtl", "replicas": unzoned}]
        zones += [{"infra_env": f"c300-mtl-az{n}", "replicas": 1} for n in (1, 2)]
        body["variables"]["nodepools"] = [{"node_type": "c300-mtl", "zones": zones}]
        return await client.post("/api/day1/clusters/preview", json=body, headers=alice)

    def written(response: httpx.Response) -> list[tuple[str, str, object]]:
        assert response.status_code == 200, response.text
        pools = yaml.safe_load(response.json()["yaml"])["nodepool"]
        return [
            (p["infraEnvName"], p["name"], (p.get("nodeLabels") or {}).get(ZONE)) for p in pools
        ]

    zoned_rows = [(f"c300-mtl-az{n}", f"c300-mtl-az{n}", f"az{n}") for n in (1, 2)]
    assert written(await preview(0)) == zoned_rows, "no empty NodePool on it"
    assert written(await preview(2)) == [("c300-mtl", "c300-mtl", None), *zoned_rows]

    body = zoned(support, 1, spec="agent-standard")
    body["variables"]["nodepools"] = [{"infra_env": "c300-kv32", "replicas": 2}]
    found = problems(await client.post("/api/day1/clusters/preview", json=body, headers=alice))
    why = "nodepools[0].infra_env: InfraEnv c300-kv32 has no zone: a VM is made on one of its "
    assert any(problem.startswith(why) for problem in found), found


async def test_an_edit_adds_a_nodepool_on_an_unzoned_infra_env_but_never_a_kubevirt_one(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    """A KV cluster and a customer's may draw from ``c300-mtl``; none from ``c300-kv32``."""
    alice = auth(support.ALICE)

    async def add(name: str, infra_env: str) -> httpx.Response:
        cluster = (await client.get(f"/api/day1/clusters/{name}", headers=alice)).json()
        values = yaml.safe_load(cluster["yaml"])
        values["nodepool"].append({"infraEnvName": infra_env, "name": infra_env, "replicas": 1})
        text = yaml.safe_dump(values, sort_keys=False)
        body = {"updated_yaml": text, "last_commit_id": cluster["last_commit_id"]}
        return await client.patch(f"/api/day1/clusters/{name}", json=body, headers=alice)

    for name in ("ocp4-prod-kv-site1-az1-a", "ocp4-prod-heron-site1"):
        added = await add(name, "c300-mtl")
        assert added.status_code == 200, added.text
    found = problems(await add("ocp4-prod-heron-site1", "c300-kv32"))
    assert any("InfraEnv c300-kv32 has no zone: a VM is made" in p for p in found), found
