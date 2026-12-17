"""An InfraEnv off the convention, split by its Agents' zone labels, over HTTP (ADR-0073).

With ``DAY1_ZONE_LABEL_SPLIT`` and the hub read, ``hp-gen11-site1-64c`` is a
node type in the zones its Agents carry, each counted; a create writes one
NodePool per zone on that InfraEnv, each selecting its zone's Agents, and the
file is one logical nodepool in sync with its flavor. Off, or without the hub,
it is one NodePool, as in 3.73.0.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator, Callable
from typing import Any

import httpx
import yaml
from fastapi import FastAPI

from wingman_core.domain.git import RepoPath
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.testing.fixtures import default_fixture_root
from wingman_day1.domain.machines import AGENT_MACHINE_REF_LABEL, INFRA_ENV_LABEL, AgentObservation
from wingman_day1.domain.mce_capacity import NodeObservation
from wingman_day1.domain.status import Condition
from wingman_day1.domain.zone_selectors import GUIDE
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FREE_AGENT, FakeHubApi
from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow

Auth = Callable[[User], dict[str, str]]
MCE = "ocp4-prod-mce-site1-a"
HP = "hp-gen11-site1-64c"
NAME = "ocp4-prod-falcon-site1"
ZONE = "topology.kubernetes.io/zone"
KUBELET = [{"name": "worker-kubeletconfig-reserved"}]
TEMPLATE = (default_fixture_root() / "wingman/cluster-specs/cluster-template.j2").read_text()


def agent(name: str, zone: str | None, *, bound: bool = False) -> AgentObservation:
    labels = {INFRA_ENV_LABEL: HP, **({ZONE: zone} if zone else {})}
    if bound:
        labels[AGENT_MACHINE_REF_LABEL] = f"m-{name}"
        return AgentObservation(
            name, labels, approved=True, conditions=(Condition("Bound", "True"),)
        )
    return AgentObservation(name, labels, approved=True, conditions=FREE_AGENT)


def hub() -> FakeHubApi:
    agents = [
        agent("a", "az1"),
        agent("b", "az1", bound=True),
        agent("c", "az2"),
        agent("d", "az3"),
    ]
    roomy = (
        NodeObservation("master-0", True, False, True, 250),
        NodeObservation("worker-0", True, False, False, 250),
        NodeObservation("worker-1", True, False, False, 250),
    )
    return FakeHubApi(
        infra_envs={MCE: {"inventory": [HP, "r760-mtl-az1"]}},
        agents={(MCE, "inventory"): [*agents, agent("e", None)]},
        nodes={MCE: roomy},
        pods={MCE: {"master-0": 120, "worker-0": 100, "worker-1": 90}},
    )


async def serve(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


def build(support: Any, gitlab: Any, identity: Any, clock: Any, **kwargs: Any) -> FastAPI:
    return support.build_app(
        gitlab=gitlab,
        hub=kwargs.pop("hub", hub()),
        identity=identity,
        day2=FakeDay2Addons(),
        clock=clock,
        **kwargs,
    )


async def read(client: httpx.AsyncClient, auth: Auth, support: Any) -> tuple[Any, Any]:
    headers = auth(support.ALICE)
    types = await client.get(f"/api/day1/mces/{MCE}/node-types", headers=headers)
    zones = await client.get(f"/api/day1/mces/{MCE}/zones", headers=headers)
    assert (types.status_code, zones.status_code) == (200, 200), types.text
    return {t["name"]: t for t in types.json()}, zones.json()


async def test_on_with_the_hub_its_zones_are_its_agents_each_counted(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    app = build(support, gitlab, identity, clock, day1_zone_label_split=True)
    async for client in serve(app):
        types, zones = await read(client, auth, support)
        schema = await client.get("/api/day1/specs/template/schema", headers=auth(support.ALICE))
    pools = next(f for f in schema.json() if f["name"] == "nodepools")["fields"]
    assert "match_agent_labels" not in [f["name"] for f in pools], "Wingman's, never the form's"
    assert types[HP] == {
        "name": HP,
        "zones": [
            {
                "zone": "az1",
                "infra_env": HP,
                "confirmed": True,
                "agents": {"total": 2, "free": 1, "bound": 1},
                "spares": 1,
            },
            {
                "zone": "az2",
                "infra_env": HP,
                "confirmed": True,
                "agents": {"total": 1, "free": 1, "bound": 0},
                "spares": 1,
            },
            {
                "zone": "az3",
                "infra_env": HP,
                "confirmed": True,
                "agents": {"total": 1, "free": 1, "bound": 0},
                "spares": 1,
            },
        ],
        "source": "hub",
        "zone_label": True,
        "unzoned_agents": 1,
    }
    assert types["r760-mtl"]["zone_label"] is False, "a convention InfraEnv is never split"
    assert zones["zone_label_split"] is True
    assert zones["zones"][0]["seen_in"] == [
        "Agents of InfraEnv hp-gen11-site1-64c",
        "InfraEnv r760-mtl-az1",
    ]


async def test_off_or_without_the_hub_it_is_one_nodepool_as_before(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    async for client in serve(build(support, gitlab, identity, clock)):
        off, off_zones = await read(client, auth, support)
    assert off[HP]["zones"] == [
        {"zone": None, "infra_env": HP, "confirmed": True, "agents": None, "spares": 4}
    ], "one NodePool on the whole InfraEnv: every free Agent of it is a spare, whatever its zone"
    assert (off[HP]["zone_label"], off[HP]["unzoned_agents"], off_zones["zone_label_split"]) == (
        False,
        None,
        False,
    )
    no_hub = build(support, gitlab, identity, clock, hub=None, day1_zone_label_split=True)
    async for client in serve(no_hub):
        repo, repo_zones = await read(client, auth, support)
    assert [(z["zone"], z["infra_env"]) for z in repo[HP]["zones"]] == [(None, HP)]
    assert (repo_zones["source"], repo_zones["zone_label_split"]) == ("day1", True), (
        "no repo knows which Agent carries which zone: the form says why it is one NodePool"
    )


def flavor(pool: dict[str, Any], *locked: str) -> dict[str, Any]:
    return {
        "apiVersion": "wingman.io/v1",
        "kind": "ClusterSpec",
        "metadata": {"name": "agent-hp", "version": "1.0.0"},
        "spec": {
            "day1": {
                "values": {"nodepools": [{"name_suffix": "gpu", **pool}]},
                "locked_paths": list(locked),
            },
            "day2": {"addons": []},
        },
    }


def body(support: Any, *replicas: int, **more: Any) -> dict[str, Any]:
    found = support.create_body(spec_name="agent-hp", spec_version="1.0.0")
    zones = [{"infra_env": HP, "zone": f"az{i + 1}", "replicas": r} for i, r in enumerate(replicas)]
    found["variables"]["nodepools"] = [
        {"node_type": HP, "zones": zones, "configs": KUBELET, **more}
    ]
    return found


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


def problems(response: httpx.Response) -> list[str]:
    assert response.status_code == 422, response.text
    return response.json()["details"]["problems"]


async def test_a_create_writes_a_nodepool_per_zone_selecting_its_agents_in_sync_with_its_flavor(
    support: Any, gitlab: InMemoryGitLab, identity: Any, clock: Any, auth: Auth
) -> None:
    provision = FakeProvisionWorkflow(clock=clock)
    app = build(support, gitlab, identity, clock, provision=provision, day1_zone_label_split=True)
    alice = auth(support.ALICE)
    async for client in serve(app):
        stored = flavor({"node_type": HP, "configs": KUBELET}, "nodepools[0].configs")
        await push(client, support, gitlab, "specs/agent-hp.yaml", yaml.safe_dump(stored))
        created = await client.post(
            "/api/day1/clusters", json=body(support, 2, 0, 1, name_suffix="gpu"), headers=alice
        )
        assert created.status_code == 202, created.text
        written = yaml.safe_load(provision.starts[-1]["content"])["nodepool"]
        assert written == [
            {
                "infraEnvName": HP,
                "name": f"{HP}-{zone}-gpu",
                "replicas": replicas,
                "labels": {"allowDeletion": False},
                "matchAgentLabels": {ZONE: zone},
                "configs": KUBELET,
                "nodeLabels": {ZONE: zone},
            }
            for zone, replicas in (("az1", 2), ("az3", 1))  # az2 at 0: none (ADR-0075)
        ]
        file = await support.provisioned(gitlab, provision.starts[-1])
        project = await support.project_id(gitlab, support.DAY1)
        text = (await gitlab.read_file(project, RepoPath(file), "main")).content
        await push(client, support, gitlab, file, text)  # the merge, as the webhook tells it
        drift = (await client.get(f"/api/day1/clusters/{NAME}/drift", headers=alice)).json()
    assert (drift["state"], drift["value_drift"], drift["missing_zone_labels"]) == (
        "in_sync",
        [],
        [],
    )


async def test_off_a_zone_by_label_is_refused_and_a_stale_template_refuses_the_create(
    support: Any, gitlab: InMemoryGitLab, identity: Any, clock: Any, auth: Auth
) -> None:
    alice = auth(support.ALICE)
    async for client in serve(build(support, gitlab, identity, clock)):
        await push(
            client,
            support,
            gitlab,
            "specs/agent-hp.yaml",
            yaml.safe_dump(flavor({"node_type": HP})),
        )
        refused = await client.post(
            "/api/day1/clusters/preview", json=body(support, 1, 1, 1), headers=alice
        )
    assert problems(refused) == [
        "nodepools[0].zones: a zone by Agent label needs DAY1_ZONE_LABEL_SPLIT (off here): a node "
        "type off the naming convention is one NodePool on its InfraEnv"
    ]
    stale = re.sub(
        r"\{% if np\.match_agent_labels.*?\{% endif %\}\n", "", TEMPLATE, flags=re.DOTALL
    )
    assert stale != TEMPLATE
    async for client in serve(build(support, gitlab, identity, clock, day1_zone_label_split=True)):
        await push(client, support, gitlab, "cluster-template.j2", stale)
        preview = await client.post(
            "/api/day1/clusters/preview", json=body(support, 1, 1), headers=alice
        )
    found = problems(preview)
    assert len(found) == 2 and all(GUIDE in p and "matchAgentLabels" in p for p in found), found
