"""A network whose names carry a site prefix (``NETWORK_SITE_PREFIX``; ADR-0014, 2026-12-22).

``f`` before the site, ``ocp4-prod-web-fsite1-a`` under ``sites/site1/``, so
no two networks have a cluster of one name: its own Wingman reads such names
as following the convention and names new clusters so, and the network that
imports its export reads them the same way.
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

SITE1 = "sites/site1/mces"
MCE = "ocp4-prod-mce-site1-a"
LARK = f"{SITE1}/{MCE}/hostedClusters/ocp4-prod-lark-site1.yaml"
WEB = "ocp4-prod-web-fsite1-a"


@pytest.fixture
async def foreground(
    support: Any,
    gitlab: InMemoryGitLab,
    identity: FakeIdentityProvider,
    day2: FakeDay2Addons,
    clock: Any,
) -> AsyncIterator[tuple[httpx.AsyncClient, dict[str, str]]]:
    """An app of that network, which also imports its own export as ``network2``."""
    day1 = await support.project_id(gitlab, support.DAY1)
    lark = (await gitlab.read_file(day1, RepoPath(LARK), "main")).content
    path = f"{SITE1}/{MCE}/hostedClusters/{WEB}.yaml"
    await support.push(gitlab, support.DAY1, branch="main", file=path, content=lark)
    app: FastAPI = support.importing_itself(
        site_prefix="f", gitlab=gitlab, hub=None, identity=identity, day2=day2, clock=clock
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        imported = await app.state.day1.networks.import_one(support.OTHER_NETWORK)
        assert imported.status.ok, imported.status.error
        token = app.state.session_tokens.issue(support.ALICE)
        yield client, {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("base", ["/api/day1", "/api/day1/networks/network2"])
async def test_its_names_follow_the_convention_there_and_where_it_is_imported(
    foreground: tuple[httpx.AsyncClient, dict[str, str]], base: str
) -> None:
    client, admin = foreground
    clusters = {
        c["name"]: c["naming"] for c in (await client.get(f"{base}/clusters", headers=admin)).json()
    }
    naming = clusters[WEB]
    assert (naming["follows_convention"], naming["env"], naming["short_name"]) == (
        True,
        "prod",
        "web",
    )
    assert clusters["ocp4-prod-lark-site1"]["follows_convention"], "an older name still reads"


async def test_a_new_cluster_is_named_with_the_prefix(
    foreground: tuple[httpx.AsyncClient, dict[str, str]],
) -> None:
    client, admin = foreground
    assert (await client.get("/api/day1/networks", headers=admin)).json()["site_prefix"] == "f"
    asked = {"site": "site1", "mce": MCE, "flavor": "agent-baseline"}
    suggested = await client.get("/api/day1/clusters/name-suggestion", params=asked, headers=admin)
    assert suggested.json()["name"].endswith("-fsite1-a"), suggested.text
    seed = "ocp4-prod-seed-site1-az1-a"
    draft = await client.get(f"/api/day1/seeds/{seed}/kv-cluster-draft", headers=admin)
    assert draft.status_code == 200, draft.text
    # The seed has KV clusters a and b, named before the prefix
    assert draft.json()["name"] == "ocp4-prod-kv-fsite1-az1-c"
