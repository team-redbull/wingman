"""Another network, read-only: each mirrored route answers what the local one does (ADR-0081).

The app exports its own repos and imports the export back as ``network2``
through the real endpoint, so the copy is this network's data: every
mirrored route must answer exactly what the local route of the same path
answers, but for what is this network's and never carried (the GitLab link,
segments-manager's links, a read's ``last_commit_id``). The viewer's side of
the same routes is held by ``test_viewer_reads_api.py``.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from wingman_core.domain.git import RepoPath
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.identity import FakeIdentityProvider
from wingman_day1.infrastructure.fakes.scale import FakeScaleWorkflow

LARK = "ocp4-prod-lark-site1"
HERZI = "ocp4-prod-herzi-site1"
KV = "ocp4-prod-kv-site1-az1-a"
FLAVOR = "agent-baseline"
NETWORK2 = "/api/day1/networks/network2"
NOT_CARRIED = ("last_commit_id", "gitlab_url", "segments_manager")
"""What a mirrored answer leaves out or holds otherwise: this network's links, its read commits."""


LARK_FILE = f"sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/{LARK}.yaml"
FLAVOR_FILE = f"specs/{FLAVOR}.yaml"
STRAY_FILE = "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/notes.txt"
"""A file that is no cluster, which the MCEs' page reports."""


async def link_lark(gitlab: InMemoryGitLab, support: Any) -> None:
    """Lark follows the flavor at 1.0.0, and the flavor has moved on to 1.1.0 since."""
    day1 = await support.project_id(gitlab, support.DAY1)
    lark = (await gitlab.read_file(day1, RepoPath(LARK_FILE), "main")).content
    header = f"# specName: {FLAVOR}\n# specVersion: 1.0.0\n"
    await support.push(gitlab, support.DAY1, branch="main", file=LARK_FILE, content=header + lark)
    specs = await support.project_id(gitlab, support.SPECS)
    flavor = (await gitlab.read_file(specs, RepoPath(FLAVOR_FILE), "main")).content
    newer = flavor.replace('version: "1.0.0"', 'version: "1.1.0"')
    await support.push(gitlab, support.SPECS, branch="main", file=FLAVOR_FILE, content=newer)


def _without(value: Any) -> Any:
    """``value`` without the fields that are this network's (``NOT_CARRIED``), at any depth."""
    if isinstance(value, dict):
        return {k: _without(v) for k, v in value.items() if k not in NOT_CARRIED}
    if isinstance(value, list):
        return [_without(v) for v in value]
    return value


@pytest.fixture
async def mirror(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
) -> AsyncIterator[tuple[FastAPI, httpx.AsyncClient]]:
    await link_lark(gitlab, support)
    await support.push(gitlab, support.DAY1, branch="main", file=STRAY_FILE, content="secret")
    app = support.importing_itself(
        gitlab=gitlab,
        hub=None,
        identity=identity,
        day2=day2,
        clock=clock,
        scale=FakeScaleWorkflow(clock=clock),
        workflows_api_url="http://workflows-orchestrator-api.test:8080",
        server_scan_url="http://server-scan.test:8000",
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        imported = await app.state.day1.networks.import_one(support.OTHER_NETWORK)
        assert imported.status.ok, imported.status.error
        yield app, client


def _headers(app: FastAPI, user: Any) -> dict[str, str]:
    return {"Authorization": f"Bearer {app.state.session_tokens.issue(user)}"}


@pytest.mark.parametrize(
    "path",
    [
        "/clusters",
        "/clusters/drift-summary",
        f"/clusters/{LARK}",
        f"/clusters/{KV}",
        f"/clusters/{LARK}/drift",
        f"/clusters/{HERZI}/drift",
        f"/clusters/{LARK}/current-yaml",
        f"/clusters/{LARK}/network",
        f"/clusters/{LARK}/scale",
        "/mces",
        "/mces?site=site1",
        "/specs",
        f"/specs/{FLAVOR}",
        f"/specs/{FLAVOR}/clusters",
        f"/specs/{FLAVOR}/drift",
        "/policies",
    ],
)
async def test_a_mirrored_route_answers_what_the_local_one_does(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any, path: str
) -> None:
    app, client = mirror
    admin = _headers(app, support.ALICE)
    local = await client.get(f"/api/day1{path}", headers=admin)
    copied = await client.get(f"{NETWORK2}{path}", headers=admin)
    assert local.status_code == copied.status_code == 200, (local.text, copied.text)
    if path.endswith("current-yaml"):
        assert copied.text == local.text
        return
    assert _without(copied.json()) == _without(local.json())


async def test_the_mces_are_an_admins_with_their_versions_and_stray_files(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any
) -> None:
    app, client = mirror
    answer = await client.get(f"{NETWORK2}/mces", headers=_headers(app, support.ALICE))
    mces = {m["name"]: m for m in answer.json()}
    assert mces["ocp4-prod-mce-site1-a"]["stray_files"] == ["notes.txt"]
    assert mces["ocp4-prod-mce-site1-a"]["hub_version"]
    assert {m["kind"] for m in mces.values()} == {"mce", "seed"}
    carried = app.state.day1.networks.view(support.OTHER_NETWORK).copy.files
    assert [f.file.text for f in carried if f.file.path == STRAY_FILE] == [""], "its name only"
    viewer = await client.get(f"{NETWORK2}/mces", headers=_headers(app, support.VIEWER))
    assert viewer.status_code == 403


async def test_a_flavors_clusters_and_the_older_version_they_are_on_are_carried(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any
) -> None:
    app, client = mirror
    admin = _headers(app, support.ALICE)
    clusters = (await client.get(f"{NETWORK2}/specs/{FLAVOR}/clusters", headers=admin)).json()
    assert [(c["name"], c["spec_version"]) for c in clusters] == [(LARK, "1.0.0")]
    assert clusters[0]["update"]["version"] == "1.1.0"
    view = app.state.day1.networks.view(support.OTHER_NETWORK)
    older = await view.specs.at_version(FLAVOR, "1.0.0")
    assert older is not None and older.metadata.version == "1.0.0"
    assert (await view.specs.get(FLAVOR)).metadata.version == "1.1.0"


async def test_its_sizes_are_the_files_and_its_runs_stay_there(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any
) -> None:
    app, client = mirror
    admin = _headers(app, support.ALICE)
    sizes = (await client.get(f"{NETWORK2}/clusters/{LARK}/scale", headers=admin)).json()
    assert sizes["nodepools"], "the file's NodePools, for the read-only cards"
    run = await client.get(f"{NETWORK2}/clusters/{LARK}/scale-run", headers=admin)
    assert (run.status_code, run.json()["code"]) == (404, "NOT_FOUND")


async def test_the_copys_links_are_left_out(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any
) -> None:
    app, client = mirror
    detail = await client.get(f"{NETWORK2}/clusters/{LARK}", headers=_headers(app, support.ALICE))
    assert (detail.json()["gitlab_url"], detail.json()["segments_manager"]) == ("", None)


async def test_the_freezes_are_the_senders_now_with_none_pending(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any
) -> None:
    app, client = mirror
    admin = _headers(app, support.ALICE)
    local = (await client.get("/api/day1/freezes", headers=admin)).json()
    copied = (await client.get(f"{NETWORK2}/freezes", headers=admin)).json()
    assert copied["freezes"] == local["freezes"]
    assert copied["pending"] == []


async def test_a_clusters_add_ons_are_day2s_answer_as_the_sender_read_it(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any, day2: FakeDay2Addons
) -> None:
    app, client = mirror
    copied = await client.get(
        f"{NETWORK2}/day2/clusters/{HERZI}/addons", headers=_headers(app, support.ALICE)
    )
    assert copied.status_code == 200, copied.text
    context = app.state.day1
    ref = await context.clusters.locate(HERZI)
    assert copied.json() == await day2.charts(ref)
    assert [a["name"] for a in copied.json()["installed"]] == ["cluster-roles"]


async def test_add_ons_day2_did_not_answer_are_unknown_not_empty(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    clock: Any,
) -> None:
    app = support.importing_itself(
        gitlab=gitlab,
        hub=None,
        identity=identity,
        day2=FakeDay2Addons(unavailable=True),
        clock=clock,
    )
    await app.state.day1.networks.import_one(support.OTHER_NETWORK)
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        copied = await client.get(
            f"{NETWORK2}/day2/clusters/{HERZI}/addons", headers=_headers(app, support.ALICE)
        )
    assert copied.status_code == 502
    assert copied.json()["code"] == "DEPENDENCY_UNAVAILABLE"
    assert "day2 unreachable" in copied.json()["detail"]


async def test_no_write_route_exists_for_another_network(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any
) -> None:
    app, client = mirror
    admin = _headers(app, support.ALICE)
    for method, path in [
        ("POST", "/clusters"),
        ("PATCH", f"/clusters/{LARK}"),
        ("DELETE", f"/clusters/{LARK}"),
        ("POST", "/specs"),
        ("PUT", f"/specs/{FLAVOR}"),
        ("POST", "/policies"),
    ]:
        answer = await client.request(method, f"{NETWORK2}{path}", headers=admin, json={})
        assert answer.status_code in (404, 405), (method, path, answer.status_code)
    writes = [
        route
        for route in app.routes
        if getattr(route, "path", "").startswith("/api/day1/networks")
        and set(getattr(route, "methods", None) or ()) - {"GET", "HEAD"}
    ]
    assert writes == []


async def test_an_unknown_network_is_404_and_one_not_imported_yet_503(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
) -> None:
    app = support.importing_itself(
        gitlab=gitlab, hub=None, identity=identity, day2=day2, clock=clock
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        admin = _headers(app, support.ALICE)
        unknown = await client.get("/api/day1/networks/network9/clusters", headers=admin)
        waiting = await client.get(f"{NETWORK2}/clusters", headers=admin)
        anonymous = await client.get(f"{NETWORK2}/clusters")
    assert (unknown.status_code, unknown.json()["code"]) == (404, "NOT_FOUND")
    assert "network9" in unknown.json()["detail"]
    assert (waiting.status_code, waiting.json()["code"]) == (503, "NETWORK_NOT_IMPORTED")
    assert "network2 is not imported yet" in waiting.json()["detail"]
    assert anonymous.status_code == 401


async def test_the_board_says_this_network_and_each_import(
    mirror: tuple[FastAPI, httpx.AsyncClient], support: Any
) -> None:
    app, client = mirror
    admin = (await client.get("/api/day1/networks", headers=_headers(app, support.ALICE))).json()
    viewer = (await client.get("/api/day1/networks", headers=_headers(app, support.VIEWER))).json()
    assert admin["network"] == "network1"
    [network2] = admin["imports"]
    assert network2["network"] == "network2"
    assert (network2["imported"], network2["ok"], network2["stale"]) == (True, True, False)
    assert network2["clusters"] > viewer["imports"][0]["clusters"] > 0, "a viewer counts tenants"
    assert network2["flavors"] == viewer["imports"][0]["flavors"] > 0
    assert network2["policies"] > 0 == viewer["imports"][0]["policies"]


async def test_a_viewers_board_hides_why_an_import_failed(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
) -> None:
    app = support.importing_itself(
        url="http://day1.test/nothing-here",
        gitlab=gitlab,
        hub=None,
        identity=identity,
        day2=day2,
        clock=clock,
    )
    await app.state.day1.networks.import_one("network2")
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        admin = (
            await client.get("/api/day1/networks", headers=_headers(app, support.ALICE))
        ).json()
        viewer = (
            await client.get("/api/day1/networks", headers=_headers(app, support.VIEWER))
        ).json()
    assert "HTTP 404" in admin["imports"][0]["error"]
    assert viewer["imports"][0]["error"] == "the last import failed; an admin can see why"
    assert (admin["imports"][0]["imported"], admin["imports"][0]["stale"]) == (False, True)
