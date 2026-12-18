"""Replacements reach what is new and ride along with a change that rolls nodes (ADR-0076, stage c).

The catalogue says what each replacement replaces, so the pickers offer
``to``. Edit cluster's review is offered a replacement only for a NodePool
whose configs or tuning the edit already changes (or adds), and never for a
flavor cluster; the chosen ones are written in the edited text, every
other line kept.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab

Auth = Callable[[User], dict[str, str]]
LARK = "ocp4-prod-lark-site1"
BASE = f"/api/day1/clusters/{LARK}"
SWAPS = f"{BASE}/policy-swaps"
LARK_PATH = f"sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/{LARK}.yaml"
WEBHOOK = {"X-Gitlab-Token": "test-webhook-secret", "X-Gitlab-Event": "Push Hook"}


async def lark_yaml(client: httpx.AsyncClient, auth: Auth, support: Any) -> str:
    return (await client.get(BASE, headers=auth(support.ALICE))).json()["yaml"]


async def test_the_catalogue_says_what_each_replacement_replaces(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = (await client.get("/api/day1/machine-configs", headers=auth(support.ALICE))).json()
    assert body["replacements"] == [
        {
            "policy": "chrony-to-ntp",
            "kind": "machine-config",
            "from": "workers-chrony-configuration",
            "to": "worker-ntp-configuration",
            "deadline": "2027-03-31",
        },
        *(
            {
                "policy": "generic-network",
                "kind": "network-config",
                "from": hardware,
                "to": "generic",
                "deadline": "2027-06-30",
            }
            for hardware in ("dell", "dell-data", "cisco")
        ),
        {
            "policy": "ring-buffer-v1",
            "kind": "machine-config",
            "from": "nic-ring-buffer-v1",
            "to": "nic-ring-buffer",
            "deadline": None,
        },
    ]


async def test_a_replicas_only_edit_is_offered_no_swap(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    edited = (await lark_yaml(client, auth, support)).replace("replicas: 3", "replicas: 4")
    response = await client.post(SWAPS, json={"content": edited}, headers=auth(support.ALICE))
    assert response.status_code == 200, response.text
    assert response.json() == {"offers": [], "content": edited, "flavor": None, "uneditable": []}


async def test_an_edit_of_a_nodepools_configs_is_offered_each_swap_for_it_ticked(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    yaml = await lark_yaml(client, auth, support)
    edited = yaml.replace("  - name: nic-ring-buffer\n", "", 1)  # the first nodepool's
    body = (await client.post(SWAPS, json={"content": edited}, headers=auth(support.ALICE))).json()
    assert [(o["policy"], o["nodepool"], o["name"]) for o in body["offers"]] == [
        ("chrony-to-ntp", 0, "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb"),
        ("generic-network", 0, "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb"),
    ]
    chrony, network = body["offers"]
    assert (chrony["replaced"], chrony["added"], chrony["network"]) == (
        ["workers-chrony-configuration"],
        ["worker-ntp-configuration"],
        False,
    )
    assert (network["replaced"], network["added"], network["network"]) == (
        ["nm-conf-prod-lark-site1-dell"],
        ["nm-conf"],
        True,
    )
    written = body["content"]
    assert "  - name: nm-conf-prod-lark-site1-dell\n" not in written
    assert "  - name: worker-ntp-configuration\n" in written
    second = written.split("# Storage nodes")[1]
    assert "workers-chrony-configuration" in second, "the second NodePool is not changed"
    assert written.split("# === Added by CI ===")[1] == yaml.split("# === Added by CI ===")[1]


async def test_an_unticked_offer_is_not_written(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    edited = (await lark_yaml(client, auth, support)).replace("  - name: nic-ring-buffer\n", "", 1)
    chosen = [{"policy": "chrony-to-ntp", "nodepool": 0}]
    body = (
        await client.post(
            SWAPS, json={"content": edited, "chosen": chosen}, headers=auth(support.ALICE)
        )
    ).json()
    assert len(body["offers"]) == 2, "every offer is still listed"
    assert "  - name: nm-conf-prod-lark-site1-dell\n" in body["content"]
    assert "  - name: worker-ntp-configuration\n" in body["content"]
    none = (
        await client.post(
            SWAPS, json={"content": edited, "chosen": []}, headers=auth(support.ALICE)
        )
    ).json()
    assert none["content"] == edited


async def test_a_flavor_cluster_is_offered_no_swap_its_flavor_carries_it(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    yaml = await lark_yaml(client, auth, support)
    header = '# specName: "agent-standard"\n# specVersion: "1.0.0"\n'
    await support.push(gitlab, support.DAY1, branch="main", file=LARK_PATH, content=header + yaml)
    pid = await support.project_id(gitlab, support.DAY1)
    await client.post("/api/webhooks/gitlab", json={"project": {"id": pid}}, headers=WEBHOOK)
    edited = (header + yaml).replace("  - name: nic-ring-buffer\n", "", 1)
    body = (await client.post(SWAPS, json={"content": edited}, headers=auth(support.ALICE))).json()
    assert (body["offers"], body["flavor"], body["content"]) == ([], "agent-standard", edited)


async def test_an_edit_that_does_not_parse_is_offered_nothing_and_a_viewer_nothing_at_all(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    broken = await client.post(SWAPS, json={"content": "nodepool: ["}, headers=auth(support.ALICE))
    assert broken.json()["offers"] == []
    viewer = await client.post(SWAPS, json={"content": "a: 1"}, headers=auth(support.VIEWER))
    assert viewer.status_code == 403
