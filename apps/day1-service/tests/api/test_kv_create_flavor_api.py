"""Creating a KV cluster from the KV clusters' flavor, over HTTP (ADR-0069's 2026-12-19 amendment).

The user (2026-12-19): "About the create KV cluster: it uses a flavor, and
the button of the create kv-cluster doesn't pull from the flavor kv." The
fixtures' ``kv`` flavor (``DAY1_KV_FLAVOR``'s default) declares one nodepool,
``hypervisors``, node type ``c200-mtl``, its configs locked, and the add-on
``redbull/cluster-roles``. The seed's hub is not read, so its pools are what
its KV cluster files name (``r760-mtl-az1``) and the flavor's node type's
``c200-mtl-az1``, unchecked. ``test_kv_create_api.py`` covers the fallback.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow

Auth = Callable[[User], dict[str, str]]
SEED = "ocp4-prod-seed-site1-az1-a"
DRAFT = f"/api/day1/seeds/{SEED}/kv-cluster-draft"
CREATE = f"/api/day1/seeds/{SEED}/kv-clusters"
NEXT = "ocp4-prod-kv-site1-az1-c"
ADDONS = '[{"name": "cluster-roles", "override_values": {}, "team": "redbull", "version": "main"}]'
EXPECTED = f"""\
# specName: "kv"
# specVersion: "1.0.0"
# wingmanAddons: {ADDONS}
owner:
  merkaz: "1000"
  anaf: "10"
  mador: "1"

mastertag: 4.18.56

nodepool:
  - infraEnvName: c200-mtl-az1
    name: c200-mtl-az1-hypervisors
    replicas: 3
    labels:
      allowDeletion: false
    configs:
      - name: nm-conf
      - name: workers-chrony-configuration
      - name: kubevirt-worker-tuning
    nodeLabels: {{"topology.kubernetes.io/zone": "az1"}}
"""


async def test_the_draft_follows_the_kv_flavor_and_says_where_each_part_comes_from(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    draft = (await client.get(DRAFT, headers=auth(support.ALICE))).json()
    assert draft == draft | {
        "name": NEXT,  # the seed's
        "zone": "az1",
        "mastertag": "4.18.56",
        "infra_env": "c200-mtl-az1",  # the flavor's node type, in the seed's zone
        "infra_envs": ["c200-mtl-az1", "r760-mtl-az1"],
        "owner": {"merkaz": "1000", "anaf": "10", "mador": "1"},  # the model's
        "yaml": EXPECTED,
        "problems": [],
        "kv_flavor": "kv",
        "flavor_status": "used",
        "flavor": {
            "name": "kv",
            "version": "1.0.0",
            "node_type": "c200-mtl",
            "gives": ["configs", "NodePool name", "node type", "add-ons"],
            "addons": ["redbull/cluster-roles main"],
            "locked": ["nodepools[*].configs"],
            "owner": {},
        },
        "sources": {"owner": "model", "configs": "flavor", "tuning": "none", "infra_env": "flavor"},
    }
    # The seed's own pool is still a choice; the flavor's locked configs stay
    params = {"infra_env": "r760-mtl-az1", "workers": 5}
    chosen = (await client.get(DRAFT, params=params, headers=auth(support.ALICE))).json()
    assert chosen["sources"]["infra_env"] == "seed"
    assert "- infraEnvName: r760-mtl-az1\n    name: r760-mtl-az1-hypervisors\n" in chosen["yaml"]
    assert (
        "replicas: 5\n" in chosen["yaml"] and "- name: kubevirt-worker-tuning\n" in chosen["yaml"]
    )


async def test_a_create_sends_the_file_with_its_header_and_the_cluster_follows_the_flavor(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    gitlab: InMemoryGitLab,
    provision: FakeProvisionWorkflow,
) -> None:
    body = {"name": NEXT, "flavor_version": "1.0.0"}
    created = await client.post(CREATE, json=body, headers=auth(support.ALICE))
    assert created.status_code == 202, created.text
    (started,) = provision.starts
    assert started == {"cluster": "prod-kv-site1-az1-c", "mce": SEED, "content": EXPECTED}
    await support.provisioned(gitlab, started)  # a person merges its merge request
    day1 = await support.project_id(gitlab, support.DAY1)
    pushed = await client.post(
        "/api/webhooks/gitlab",
        json={"object_kind": "push", "project": {"id": day1}, "ref": "refs/heads/main"},
        headers={"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"},
    )
    assert pushed.json() == {"status": "ok"}
    cluster = await client.get(f"/api/day1/clusters/{NEXT}", headers=auth(support.ALICE))
    metadata = cluster.json()["metadata"]
    assert (metadata["spec_name"], metadata["spec_version"]) == ("kv", "1.0.0")
    # Its add-ons are requested as a tenant's are: installed after the merge (ADR-0016)
    assert [(a["team"], a["name"]) for a in metadata["requested_addons"]] == [
        ("redbull", "cluster-roles")
    ]


async def test_a_flavor_version_other_than_the_one_the_draft_showed_is_a_conflict(
    client: httpx.AsyncClient, auth: Auth, support: Any, provision: FakeProvisionWorkflow
) -> None:
    for seen in ("0.9.0", None):  # an older version, or none (the fallback's draft)
        body = {"name": NEXT, "flavor_version": seen}
        stale = await client.post(CREATE, json=body, headers=auth(support.ALICE))
        assert (stale.status_code, stale.json()["code"]) == (409, "REVISION_CONFLICT"), seen
        assert "flavor kv is now v1.0.0" in stale.json()["detail"]
    assert provision.starts == []
    # Not sent: not checked (a client from before the amendment)
    unchecked = await client.post(CREATE, json={"name": NEXT}, headers=auth(support.ALICE))
    assert unchecked.status_code == 202, unchecked.text


async def test_a_flavor_with_more_than_one_nodepool_makes_no_kv_cluster(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    two = (
        "metadata: {name: kv, version: '2.0.0'}\n"
        "spec:\n  day1:\n    values:\n      nodepools:\n"
        "        - {name_suffix: hypervisors}\n        - {name_suffix: spare}\n"
    )
    await support.push(gitlab, support.SPECS, branch="main", file="specs/kv.yaml", content=two)
    draft = (await client.get(DRAFT, headers=auth(support.ALICE))).json()
    assert (draft["flavor_status"], draft["yaml"]) == ("used", None)
    assert draft["problems"] == [
        "flavor kv declares 2 nodepools (hypervisors, spare); a KV cluster has one NodePool "
        "(ADR-0069's 2026-12-19 amendment)"
    ]


async def test_a_flavor_that_cannot_be_read_is_a_problem_and_refuses_the_create(
    client: httpx.AsyncClient,
    auth: Auth,
    support: Any,
    gitlab: InMemoryGitLab,
    provision: FakeProvisionWorkflow,
) -> None:
    broken = "metadata: {name: kv, version: '2.0.0'}\nspec: {day1: {values: 7}}\n"
    await support.push(gitlab, support.SPECS, branch="main", file="specs/kv.yaml", content=broken)
    draft = (await client.get(DRAFT, headers=auth(support.ALICE))).json()
    assert (draft["flavor_status"], draft["flavor"], draft["yaml"]) == ("unreadable", None, None)
    assert draft["problems"][0] == "flavor kv cannot be read: the spec is not a valid ClusterSpec"
    refused = await client.post(CREATE, json={"name": NEXT}, headers=auth(support.ALICE))
    assert (refused.status_code, refused.json()["code"]) == (422, "VALIDATION_ERROR")
    assert provision.starts == []
