"""MCE placement over HTTP (ADR-0050): the read, and create checking the chosen MCE.

site1 has three prod MCEs: ``-a`` (the fixtures' six cluster files, one of
them owner 7's), ``-b`` (empty, roomy) and ``-c`` (empty, 40 free pods,
hosting only 4.16 and 4.17). The create body's nodepools need two servers of
each of two server pools: ``-a`` and ``-b`` have them free and healthy (one of
``-a``'s Dell servers is in maintenance, one Dell Agent is in no server-scan
row); ``-c`` has none.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from dataclasses import replace
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from wingman_core.domain.git import FileDiff, RepoPath
from wingman_core.domain.merge_request import NewMergeRequest
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.api.v1.placement import parse_needs
from wingman_day1.application.placement import added_text, file_needs, mador_of, preset_needs
from wingman_day1.domain.errors import HubDeniedError
from wingman_day1.domain.infra_env_pools import InfraEnvObservation
from wingman_day1.domain.machines import BMH_LABEL, INFRA_ENV_LABEL, AgentObservation
from wingman_day1.domain.mce_capacity import NodeObservation
from wingman_day1.domain.servers import ServerRow
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FREE_AGENT, FakeHubApi
from wingman_day1.infrastructure.fakes.identity import FakeIdentityProvider
from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow
from wingman_day1.integrations.server_scan.infrastructure.fake import FakeServerInventory

Auth = Callable[[User], dict[str, str]]

A, B, C = (f"ocp4-prod-mce-site1-{x}" for x in "abc")
PLACEMENT = "/api/day1/placement"
VERSION = "4.18.56"
MASTER = NodeObservation("master-0", True, False, True, 250)
DELL, HP = "dell-r660-site1-128c-1024gb-5tb", "hp-gen11-site1-64c"
G12 = "g12-mtl-az1"
"""An InfraEnv only A has, with no free Agent: a new cluster's nodes are servers herzi installs."""
AGENTS = {
    A: [("s1", DELL), ("s2", DELL), ("s5", DELL), ("ghost", DELL), ("s6", HP), ("s7", HP)],
    B: [("s3", DELL), ("s4", DELL), ("s8", HP), ("s9", HP)],
}
"""Each MCE's free Agents: the server they are, and their InfraEnv."""


def workers(*names: str, pods: int = 250) -> tuple[NodeObservation, ...]:
    return (MASTER, *(NodeObservation(n, True, False, False, pods) for n in names))


def spare(name: str, mce: str, **changes: Any) -> ServerRow:
    row = ServerRow(
        id=f"srv_{name}",
        name=name,
        state="INSTALLED_TO_INVENTORY",
        health="HEALTHY",
        site="site1",
        mce=mce,
    )
    return replace(row, **changes)


def free_agent(server: str, infra_env: str) -> AgentObservation:
    return AgentObservation(
        name=f"agent-{server}",
        labels={INFRA_ENV_LABEL: infra_env, BMH_LABEL: server},
        approved=True,
        conditions=FREE_AGENT,
    )


def placement_hub(**more: Any) -> FakeHubApi:
    return FakeHubApi(
        nodes={A: workers("a-0", "a-1"), B: workers("b-0", "b-1"), C: workers("c-0")},
        pods={
            A: {"master-0": 200, "a-0": 180, "a-1": 170},
            B: {"b-0": 20, "b-1": 30},
            C: {"c-0": 210},
        },
        infra_envs={A: {"inventory": [DELL, HP, G12]}, B: {"inventory": [DELL, HP]}},
        agents={
            (mce, "inventory"): [free_agent(server, infra_env) for server, infra_env in agents]
            for mce, agents in AGENTS.items()
        },
        **more,
    )


def fleet() -> list[ServerRow]:
    """server-scan's rows for the free Agents (but ``ghost``): spare servers of their MCE."""
    return [
        spare(server, mce, maintenance=server == "s2")
        for mce, agents in AGENTS.items()
        for server, _ in agents
        if server != "ghost"
    ]


async def add_mces(support: Any, gitlab: InMemoryGitLab) -> None:
    for mce, minors in ((B, '["4.18", "4.17", "4.16"]'), (C, '["4.17", "4.16"]')):
        for file, content in (
            (f"sites/site1/mces/{mce}/values.yaml", "mastertag: 4.16.27-x86_64\n"),
            (f"sites/site1/mces/{mce}/version.yaml", "mastertag: 4.16.27-x86_64\n"),
            (f"upgrade/mces/{mce}.yaml", f"mce:\n  supportedHostedVersions: {minors}\n"),
        ):
            await support.push(gitlab, support.DAY1, branch="main", file=file, content=content)


@pytest.fixture
async def placed_app(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    provision: FakeProvisionWorkflow,
) -> FastAPI:
    await add_mces(support, gitlab)
    inventory = FakeServerInventory(fleet())
    return support.build_app(
        gitlab=gitlab,
        hub=placement_hub(),
        identity=identity,
        day2=day2,
        clock=clock,
        inventory=inventory,
        provision=provision,
    )


@pytest.fixture
async def placed(placed_app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=placed_app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


async def get_placement(
    client: httpx.AsyncClient, headers: dict[str, str], **query: str | list[str]
) -> dict[str, Any]:
    response = await client.get(
        PLACEMENT, params={"site": "site1", "env": "prod", **query}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def by_mce(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {c["mce"]: c for c in body["candidates"]}


# ── The read ─────────────────────────────────────────────────────────────────


async def test_without_a_version_it_lists_what_the_candidates_host_and_picks_nothing(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = await get_placement(placed, auth(support.ALICE))
    assert [c["mce"] for c in body["candidates"]] == [A, B, C]
    assert (body["pick"], body["why"]) == (None, None)
    assert body["problems"] == ["Choose an OpenShift version."]
    assert body["versions"][:3] == ["4.18.56", "4.17.58", "4.16.55"]
    assert body["min_free_pods"] == 70
    assert {c["checks"][0]["status"] for c in body["candidates"]} == {"unknown"}


async def test_the_pick_its_numbers_and_why(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = await get_placement(
        placed,
        auth(support.ALICE),
        version=f"{VERSION}-x86_64",
        owner="7",
        flavor="agent-standard",
    )
    assert (body["version"], body["owner"], body["flavor"]) == (VERSION, "7", "agent-standard")
    assert body["needs"] == [], "the flavor names no InfraEnv, and the form sent no need"
    assert body["pick"] == B
    assert body["why"] == f"{B} has the fewest clusters of owner 7: 0, against 1 on {A}."
    assert [(c["mce"], c["rank"]) for c in body["candidates"]] == [(B, 1), (A, 2), (C, None)]
    found = by_mce(body)
    assert found[A]["clusters"] == 6
    assert (found[A]["owner_clusters"], found[B]["owner_clusters"]) == (1, 0)
    assert found[A]["behind_on"] == "owner_clusters"
    assert found[A]["spare"] == {"total": 5, "usable": 4}
    assert found[B]["spare"] == {"total": 4, "usable": 4}
    assert found[C]["spare"] is None
    assert found[C]["spare_detail"] == (
        f"server-scan names no server for {C}, so its spare servers are unknown."
    )
    assert found[B]["pods"] == {
        "free": 450,
        "allocatable": 500,
        "used": 50,
        "nodes_counted": 2,
        "nodes_excluded": {
            "control_plane": 1,
            "infra": 0,
            "not_ready": 0,
            "unschedulable": 0,
            "tainted": 0,
        },
    }
    assert found[C]["eligible"] is False
    assert [(c["check"], c["status"]) for c in found[C]["checks"]] == [
        ("version", "fail"),
        ("free_pods", "fail"),
        ("servers", "pass"),
        ("readable", "pass"),
    ]
    assert found[C]["checks"][1]["detail"] == "40 free pods; a new cluster needs 70."
    assert body["server_scan_error"] is None


async def test_the_min_free_pods_is_a_setting(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    auth: Auth,
) -> None:
    await add_mces(support, gitlab)
    app = support.build_app(
        gitlab=gitlab,
        hub=placement_hub(),
        identity=identity,
        day2=day2,
        clock=clock,
        placement_min_free_pods=30,
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        body = await get_placement(client, auth(support.ALICE), version="4.17.58")
    assert by_mce(body)[C]["eligible"] is True
    assert body["server_scan_error"] == (
        "server-scan is not configured (SERVER_SCAN_URL), so spare servers are unknown."
    )


@pytest.mark.parametrize(
    ("query", "status"),
    [
        ({"site": "site9", "env": "prod"}, 404),
        ({"site": "site1", "env": "staging"}, 422),
        ({"site": "site1", "env": "prod", "owner": "seven"}, 422),
        ({"site": "site1", "env": "prod", "version": "4.18"}, 422),
        ({"env": "prod"}, 422),
    ],
)
async def test_bad_inputs_are_problems(
    placed: httpx.AsyncClient, auth: Auth, support: Any, query: dict[str, str], status: int
) -> None:
    response = await placed.get(PLACEMENT, params=query, headers=auth(support.ALICE))
    assert response.status_code == status
    assert response.headers["content-type"].startswith("application/problem+json")


@pytest.fixture
async def live_off(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    provision: FakeProvisionWorkflow,
) -> AsyncIterator[tuple[httpx.AsyncClient, FastAPI]]:
    """Live status off (no hub, as on the sandbox), server-scan on."""
    await add_mces(support, gitlab)
    app = support.build_app(
        gitlab=gitlab,
        hub=None,
        identity=identity,
        day2=day2,
        clock=clock,
        inventory=FakeServerInventory(fleet()),
        provision=provision,
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client, app


NOT_CHECKED = "Not checked: live MCE reads are off (CLUSTER_STATUS_ENABLED=false)."


async def test_without_live_reads_placement_decides_on_git_and_server_scan(
    live_off: tuple[httpx.AsyncClient, FastAPI], auth: Auth, support: Any
) -> None:
    """ADR-0050's amendment: placement always runs, and says what it did not check."""
    client, _ = live_off
    body = await get_placement(
        client, auth(support.ALICE), version=VERSION, owner="7", need=f"{DELL}:9"
    )
    assert body["live_reads"] is False
    assert body["pick"] == B
    assert body["why"] == f"{B} has the fewest clusters of owner 7: 0, against 1 on {A}."
    found = by_mce(body)
    for mce in (A, B):
        assert [(c["check"], c["status"]) for c in found[mce]["checks"]] == [
            ("version", "pass"),
            ("free_pods", "not_checked"),
            ("servers", "not_checked"),
            ("readable", "not_checked"),
        ]
        assert {c["detail"] for c in found[mce]["checks"][1:]} == {NOT_CHECKED}
        assert (found[mce]["pods"], found[mce]["server_pools"], found[mce]["eligible"]) == (
            None,
            [],
            True,
        )
    assert found[A]["spare"] == {"total": 5, "usable": 4}, "server-scan still counts"
    assert found[C]["eligible"] is False, "the version is still checked"
    assert found[C]["checks"][0]["status"] == "fail"


async def test_without_live_reads_no_version_still_means_no_pick(
    live_off: tuple[httpx.AsyncClient, FastAPI], auth: Auth, support: Any
) -> None:
    client, _ = live_off
    body = await get_placement(client, auth(support.ALICE))
    assert (body["pick"], body["problems"]) == (None, ["Choose an OpenShift version."])


async def test_without_live_reads_create_follows_the_same_rule(
    live_off: tuple[httpx.AsyncClient, FastAPI],
    auth: Auth,
    support: Any,
    provision: FakeProvisionWorkflow,
) -> None:
    client, app = live_off
    refused = await client.post(
        "/api/day1/clusters", json=support.create_body(), headers=auth(support.ALICE)
    )
    assert refused.json()["detail"] == f"Choosing {A} over Wingman's pick {B} needs a reason"
    created = await client.post(
        "/api/day1/clusters",
        json=support.create_body(mce=B, placement={"pick": B}),
        headers=auth(support.ALICE),
    )
    assert created.status_code == 202, created.text
    assert [start["mce"] for start in provision.starts] == [B]
    assert sample(app, "picked") == 1
    failing = await client.post(
        "/api/day1/clusters/preview",
        json=support.create_body(
            "ocp4-prod-raven-site1",
            mce=C,
            placement={"pick": B, "reason": "quieter"},
        ),
        headers=auth(support.ALICE),
    )
    assert failing.status_code == 422, "the version is checked with live reads off too"
    assert f"is not offered on MCE {C}" in failing.json()["detail"]


async def test_an_mce_whose_token_may_not_list_pods_is_unreadable_and_never_picked(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    auth: Auth,
) -> None:
    await add_mces(support, gitlab)
    hub = FakeHubApi(nodes={A: workers("a-0")}, denied=[B], unavailable=[C])
    app = support.build_app(gitlab=gitlab, hub=hub, identity=identity, day2=day2, clock=clock)
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        body = await get_placement(client, auth(support.ALICE), version=VERSION)
    found = by_mce(body)
    assert body["pick"] == A
    assert found[B]["pods"] is None
    assert found[B]["checks"][3]["status"] == "fail"
    assert "may not list nodes and pods" in found[B]["checks"][3]["detail"]
    assert "unreachable" in found[C]["checks"][3]["detail"]


# ── Create ───────────────────────────────────────────────────────────────────


def sample(app: FastAPI, decision: str) -> float:
    value = app.state.metrics.registry.get_sample_value(
        "wingman_placement_decisions_total", {"decision": decision}
    )
    return value or 0.0


def chosen(caplog: pytest.LogCaptureFixture) -> Any:
    """The one ``mce_placement_chosen`` event the create logged (ADR-0050)."""
    (event,) = [r for r in caplog.records if getattr(r, "event", None) == "mce_placement_chosen"]
    return event


async def test_creating_on_the_pick_starts_it_there_and_logs_the_numbers(
    placed: httpx.AsyncClient,
    placed_app: FastAPI,
    auth: Auth,
    support: Any,
    provision: FakeProvisionWorkflow,
    caplog: pytest.LogCaptureFixture,
) -> None:
    body = support.create_body(
        mce=B, name="ocp4-prod-falcon-site1", placement={"pick": B, "reason": None}
    )
    preview = await placed.post(
        "/api/day1/clusters/preview", json=body, headers=auth(support.ALICE)
    )
    assert preview.status_code == 200, preview.text
    assert sample(placed_app, "picked") == 0, "a preview is not a decision"
    with caplog.at_level("INFO"):
        created = await placed.post("/api/day1/clusters", json=body, headers=auth(support.ALICE))
    assert created.status_code == 202, created.text
    assert [start["mce"] for start in provision.starts] == [B]
    event = chosen(caplog)
    assert (event.mce, event.pick, event.override, event.reason) == (B, B, False, None)
    numbers = {c["mce"]: c for c in event.candidates}
    assert (numbers[B]["clusters"], numbers[B]["free_pods"], numbers[B]["failures"]) == (0, 450, [])
    assert numbers[C]["free_pods"] == 40
    assert sample(placed_app, "picked") == 1


async def test_another_mce_needs_a_reason_and_the_reason_is_recorded(
    placed: httpx.AsyncClient,
    placed_app: FastAPI,
    auth: Auth,
    support: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    body = support.create_body(placement={"pick": B})
    refused = await placed.post("/api/day1/clusters", json=body, headers=auth(support.ALICE))
    assert (refused.status_code, refused.json()["code"]) == (422, "VALIDATION_ERROR")
    assert refused.json()["detail"] == f"Choosing {A} over Wingman's pick {B} needs a reason"
    assert sample(placed_app, "refused") == 1
    body["placement"] = {"pick": B, "reason": "Next to the owner's\nstorage"}
    with caplog.at_level("INFO"):
        created = await placed.post("/api/day1/clusters", json=body, headers=auth(support.ALICE))
    assert created.status_code == 202, created.text
    event = chosen(caplog)
    assert (event.mce, event.pick, event.override) == (A, B, True)
    assert event.reason == "Next to the owner's storage"
    assert sample(placed_app, "override") == 1


async def test_an_mce_that_fails_a_check_is_refused_with_its_reasons(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = support.create_body(
        mce=C,
        variables={**support.create_body()["variables"], "openshift_release_version": "4.17.58"},
        placement={"pick": B, "reason": "it is quieter"},
    )
    refused = await placed.post(
        "/api/day1/clusters/preview", json=body, headers=auth(support.ALICE)
    )
    assert (refused.status_code, refused.json()["code"]) == (422, "VALIDATION_ERROR")
    assert refused.json()["detail"] == f"MCE {C} cannot take this cluster"
    assert refused.json()["details"]["problems"] == [
        "free_pods: 40 free pods; a new cluster needs 70.",
        f"servers: {DELL}: 2 nodes; this MCE has no InfraEnv {DELL}; "
        f"{HP}: 2 nodes; this MCE has no InfraEnv {HP}.",
    ]


async def test_a_pick_that_moved_since_the_form_is_a_conflict_naming_the_new_pick(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = support.create_body(placement={"pick": A})
    stale = await placed.post("/api/day1/clusters/preview", json=body, headers=auth(support.ALICE))
    assert (stale.status_code, stale.json()["code"]) == (409, "REVISION_CONFLICT")
    assert stale.json()["details"] == {"pick": B}
    assert stale.json()["detail"].startswith(f"Wingman's pick changed from {A} to {B}")


async def test_the_provision_workflows_open_mr_counts_on_its_mce_and_for_its_owner(
    placed: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    # The workflow's MR has no label and its own title: its branch says it creates a cluster
    await support.open_provision_mr(gitlab, "ocp4-prod-falcon-site1", mce=B, mador="7")
    await support.open_provision_mr(gitlab, "ocp4-prod-orca-site1", mce=B, branch="someone/orca")
    body = await get_placement(placed, auth(support.ALICE), version=VERSION, owner="7")
    found = by_mce(body)
    assert (found[B]["clusters"], found[B]["open_creates"], found[B]["owner_clusters"]) == (1, 1, 1)
    assert body["pick"] == B, "owner 7 has one on each now; B has fewer clusters"
    assert found[A]["behind_on"] == "clusters"
    assert body["problems"] == []


async def test_the_chosen_mce_goes_to_the_provision_workflow(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    auth: Auth,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await add_mces(support, gitlab)
    provision = FakeProvisionWorkflow(clock=clock)
    app = support.build_app(
        gitlab=gitlab,
        hub=placement_hub(),
        identity=identity,
        day2=day2,
        clock=clock,
        provision=provision,
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    body = support.create_body(placement={"pick": B, "reason": "owner asked"})
    with caplog.at_level("INFO"):
        async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
            started = await client.post(
                "/api/day1/clusters", json=body, headers=auth(support.ALICE)
            )
    assert started.status_code == 202, started.text
    assert [start["mce"] for start in provision.starts] == [A]
    (event,) = [r for r in caplog.records if getattr(r, "event", None) == "mce_placement_chosen"]
    assert (event.mce, event.pick, event.override, event.reason) == (A, B, True, "owner asked")  # ty: ignore[unresolved-attribute]


# ── Sources that cannot answer ───────────────────────────────────────────────


async def test_an_open_create_whose_diff_is_not_ready_is_named_and_not_counted(
    placed: httpx.AsyncClient, auth: Auth, support: Any, gitlab: InMemoryGitLab
) -> None:
    pid = await support.project_id(gitlab, support.DAY1)
    await gitlab.create_branch(pid, "provision-cluster/ocp4-prod-x-site1", "main")
    await gitlab.create_merge_request(
        pid,
        NewMergeRequest(
            source_branch="provision-cluster/ocp4-prod-x-site1",
            target_branch="main",
            title=f"Provision hosted cluster ocp4-prod-x-site1 on {A}",
        ),
    )
    body = await get_placement(placed, auth(support.ALICE), version=VERSION)
    assert by_mce(body)[A]["open_creates"] == 0
    (problem,) = body["problems"]
    assert "adds no cluster file yet" in problem


async def test_server_scan_down_makes_every_spare_count_unknown(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    auth: Auth,
) -> None:
    await add_mces(support, gitlab)
    app = support.build_app(
        gitlab=gitlab,
        hub=placement_hub(),
        identity=identity,
        day2=day2,
        clock=clock,
        inventory=FakeServerInventory(unavailable=True),
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        body = await get_placement(client, auth(support.ALICE), version=VERSION, owner="7")
    assert body["server_scan_error"].startswith("server-scan could not be read")
    assert {c["mce"]: c["spare"] for c in body["candidates"]} == {A: None, B: None, C: None}
    assert body["pick"] == B, "unknown spare everywhere still ranks on the rest"


def test_a_new_files_text_comes_from_its_added_lines() -> None:
    diff = FileDiff(
        old_path=RepoPath("x.yaml"),
        new_path=RepoPath("x.yaml"),
        new_file=True,
        deleted_file=False,
        renamed_file=False,
        diff=(
            '@@ -0,0 +1,3 @@\n+owner:\n+  mador: "0042"\n+mastertag: 4.18.56\n'
            "\\ No newline at end of file\n"
        ),
    )
    assert added_text(diff) == 'owner:\n  mador: "0042"\nmastertag: 4.18.56\n'
    assert mador_of(added_text(diff)) == "0042"


@pytest.mark.parametrize(
    ("content", "mador"),
    [
        ('owner:\n  mador: "7"\n', "7"),
        ("owner:\n  mador: 7\n", "7"),
        ("owner:\n  merkaz: '1'\n", None),
        ("mastertag: 4.18.56\n", None),
        ("owner: [\n", None),
    ],
)
def test_a_files_mador(content: str, mador: str | None) -> None:
    assert mador_of(content) == mador


# ── Free servers in each server pool ────────────────────────────────────────────────


def servers_check(candidate: dict[str, Any]) -> tuple[str, str]:
    check = next(c for c in candidate["checks"] if c["check"] == "servers")
    return check["status"], check["detail"]


async def test_the_needs_the_form_sends_are_checked_per_type(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = await get_placement(
        placed,
        auth(support.ALICE),
        version=VERSION,
        need=[f"{DELL}:1", f"{DELL}:1", f"{HP}:2"],
    )
    assert body["needs"] == [
        {"infra_env": DELL, "infra_envs": [DELL], "replicas": 2},
        {"infra_env": HP, "infra_envs": [HP], "replicas": 2},
    ]
    found = by_mce(body)
    assert found[A]["server_pools"][0] == {
        "infra_env": DELL,
        "infra_envs": [DELL],
        "needed": 2,
        "free_agents": 4,
        "healthy": 2,
        "not_in_server_scan": 1,
        "health_checked": True,
        "used": 0,
        "missing": [],
        "status": "pass",
        "detail": f"{DELL}: 2 nodes; 2 healthy spares here (1 more free, not in server-scan)",
    }
    assert servers_check(found[B])[0] == "pass"
    assert servers_check(found[C]) == (
        "fail",
        f"{DELL}: 2 nodes; this MCE has no InfraEnv {DELL}; "
        f"{HP}: 2 nodes; this MCE has no InfraEnv {HP}.",
    )
    assert found[C]["server_pools"][0]["missing"] == [DELL]


async def test_more_nodes_than_spares_still_leaves_a_pick(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    """A: 2 healthy Dell spares, one free Agent not in server-scan; B: 2 Dell: both pass."""
    body = await get_placement(placed, auth(support.ALICE), version=VERSION, need=f"{DELL}:3")
    found = by_mce(body)
    assert servers_check(found[A]) == (
        "pass",
        f"{DELL}: 3 nodes; 2 healthy spares here (1 more free, not in server-scan).",
    )
    assert servers_check(found[B]) == ("pass", f"{DELL}: 3 nodes; 2 healthy spares here.")
    assert body["pick"] in (A, B)


async def test_an_infraenv_the_pick_lacks_takes_it_out(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    """Without needs B is the pick (owner 7 has none there); B has no InfraEnv g12-mtl-az1."""
    plain = await get_placement(placed, auth(support.ALICE), version=VERSION, owner="7")
    assert plain["pick"] == B
    zoned = await get_placement(
        placed, auth(support.ALICE), version=VERSION, owner="7", need=f"{G12}:3"
    )
    assert servers_check(by_mce(zoned)[B]) == (
        "fail",
        f"{G12}: 3 nodes; this MCE has no InfraEnv {G12}.",
    )
    assert servers_check(by_mce(zoned)[A]) == ("pass", f"{G12}: 3 nodes; 0 healthy spares here.")
    assert zoned["pick"] == A


async def test_create_checks_the_infraenvs_its_own_nodepools_name(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    variables = {**support.create_body()["variables"]}
    variables["nodepools"] = support.nodepools(G12, replicas=3)
    body = support.create_body(mce=B, variables=variables, placement={"pick": B})
    refused = await placed.post(
        "/api/day1/clusters/preview", json=body, headers=auth(support.ALICE)
    )
    assert (refused.status_code, refused.json()["code"]) == (422, "VALIDATION_ERROR")
    assert refused.json()["detail"] == f"MCE {B} cannot take this cluster"
    assert refused.json()["details"]["problems"] == [
        f"servers: {G12}: 3 nodes; this MCE has no InfraEnv {G12}."
    ]


@pytest.mark.parametrize(
    "need",
    [f"{DELL}", f"{DELL}:x", f"{DELL}:0", f"{DELL}:1001", "Not_A_Label:2", ":2"],
)
async def test_a_need_that_is_not_a_type_and_replicas_is_a_problem(
    placed: httpx.AsyncClient, auth: Auth, support: Any, need: str
) -> None:
    response = await placed.get(
        PLACEMENT,
        params={"site": "site1", "env": "prod", "need": need},
        headers=auth(support.ALICE),
    )
    assert (response.status_code, response.json()["code"]) == (422, "VALIDATION_ERROR")


async def test_an_unknown_flavor_is_not_found(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    response = await placed.get(
        PLACEMENT,
        params={"site": "site1", "env": "prod", "flavor": "rcs"},
        headers=auth(support.ALICE),
    )
    assert response.status_code == 404


async def test_infraenvs_the_token_may_not_list_make_the_servers_unknown(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    auth: Auth,
) -> None:
    class NoInfraEnvs(FakeHubApi):
        async def infra_envs(self, mce: str, **_: Any) -> list[InfraEnvObservation]:
            raise HubDeniedError(
                f"MCE {mce!r} hub API denied Wingman's token (403) on GET infraenvs"
            )

    hub = NoInfraEnvs(nodes={A: workers("a-0"), B: workers("b-0")})
    app = support.build_app(
        gitlab=gitlab,
        hub=hub,
        identity=identity,
        day2=day2,
        clock=clock,
        inventory=FakeServerInventory(fleet()),
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        body = await get_placement(client, auth(support.ALICE), version=VERSION, need=f"{DELL}:1")
    status, detail = servers_check(by_mce(body)[A])
    assert status == "unknown"
    assert "Its token may not list InfraEnvs" in detail
    assert body["pick"] is None


async def test_agents_the_token_may_not_list_leave_only_the_spares_unknown(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    auth: Auth,
) -> None:
    class NoAgents(FakeHubApi):
        async def infra_env_agents(self, mce: str, **_: Any) -> list[AgentObservation]:
            raise HubDeniedError(f"MCE {mce!r} hub API denied Wingman's token (403) on GET agents")

    hub = NoAgents(
        nodes={A: workers("a-0"), B: workers("b-0")},
        infra_envs={A: {"inventory": [DELL]}, B: {"inventory": [DELL]}},
    )
    app = support.build_app(
        gitlab=gitlab,
        hub=hub,
        identity=identity,
        day2=day2,
        clock=clock,
        inventory=FakeServerInventory(fleet()),
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        body = await get_placement(client, auth(support.ALICE), version=VERSION, need=f"{DELL}:1")
    assert servers_check(by_mce(body)[A]) == (
        "pass",
        f"{DELL}: 1 node; its spares unknown: the MCE's Agents could not be read.",
    )
    assert body["pick"] is not None


async def test_without_server_scan_the_spares_are_counted_as_they_are(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
    auth: Auth,
) -> None:
    app = support.build_app(
        gitlab=gitlab, hub=placement_hub(), identity=identity, day2=day2, clock=clock
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        body = await get_placement(client, auth(support.ALICE), version=VERSION, need=f"{DELL}:6")
    found = by_mce(body)
    assert found[A]["server_pools"][0]["health_checked"] is False
    assert servers_check(found[A]) == (
        "pass",
        f"{DELL}: 6 nodes; 4 spares here, their health not checked (server-scan is not "
        "configured).",
    )


async def test_an_empty_need_says_no_needs_and_skips_the_flavor(
    placed: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = await get_placement(placed, auth(support.ALICE), version=VERSION, need="")
    assert body["needs"] == []
    assert {servers_check(c)[1] for c in body["candidates"]} == {
        "No nodepool names a node type yet."
    }


def test_needs_from_the_query_the_flavor_and_the_file() -> None:
    assert parse_needs(["", f"{DELL}:2", f"{HP}:1"]) == [(DELL, 2), (HP, 1)]
    assert parse_needs([""]) == []
    presets = [
        {"infra_env": DELL, "replicas": 3},
        {"infra_env": HP},
        {"replicas": 2},
        {"infra_env": " ", "replicas": 1},
        "not a nodepool",
    ]
    # A flavor's older preset replicas are where the form starts, else the template's 2;
    # its nodepool_ratio is never read (ADR-0040's 2026-12-03 amendment)
    assert preset_needs(presets) == [(DELL, 3), (HP, 2)]
    assert preset_needs(None) == []
    content = (
        f"nodepool:\n  - infraEnvName: {DELL}\n    replicas: 3\n"
        f"  - infraEnvName: {HP}\n    replicas: 2\n  - infraEnvName: {HP}\n"
    )
    assert file_needs(content) == [(DELL, 3), (HP, 2)]
    assert file_needs("nodepool: [\n") == []
