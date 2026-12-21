"""``GET /export/metrics`` (ADR-0081): mounted when asked, behind its token, the same page twice."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from prometheus_client.parser import text_string_to_metric_families
from pydantic import SecretStr

from wingman_core.domain.git import RepoPath
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.network_settings import NetworkSettings


def _app(
    support: Any, gitlab: InMemoryGitLab, day2: FakeDay2Addons, clock: Any, **network: Any
) -> FastAPI:
    return support.build_app(
        gitlab=gitlab,
        hub=None,
        identity=None,
        day2=day2,
        clock=clock,
        network=NetworkSettings(**network),
    )


@pytest.fixture
async def exporting(
    support: Any, gitlab: InMemoryGitLab, day2: FakeDay2Addons, clock: Any
) -> AsyncIterator[httpx.AsyncClient]:
    app = _app(
        support,
        gitlab,
        day2,
        clock,
        network_export_enabled=True,
        network_export_token=SecretStr("bridge-token"),
    )
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


def _series(text: str) -> dict[str, list[tuple[dict[str, str], float]]]:
    return {
        m.name: [(dict(s.labels), s.value) for s in m.samples]
        for m in text_string_to_metric_families(text)
    }


async def test_the_export_is_not_mounted_unless_asked(
    support: Any, gitlab: InMemoryGitLab, day2: FakeDay2Addons, clock: Any
) -> None:
    transport = httpx.ASGITransport(app=_app(support, gitlab, day2, clock))
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        assert (await client.get("/export/metrics")).status_code == 404


async def test_the_token_is_asked_for_when_one_is_set(exporting: httpx.AsyncClient) -> None:
    assert (await exporting.get("/export/metrics")).status_code == 401
    wrong = await exporting.get("/export/metrics", headers={"Authorization": "Bearer nope"})
    assert wrong.status_code == 401
    right = await exporting.get("/export/metrics", headers={"Authorization": "Bearer bridge-token"})
    assert right.status_code == 200
    assert right.headers["content-type"].startswith("text/plain")


async def test_each_cluster_is_a_series_with_its_facts(
    exporting: httpx.AsyncClient, support: Any, gitlab: InMemoryGitLab
) -> None:
    header = "# specName: agent-baseline\n# specVersion: 1.0.0\n"
    path = "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/ocp4-prod-lark-site1.yaml"
    pid = await support.project_id(gitlab, support.DAY1)
    lark_text = (await gitlab.read_file(pid, RepoPath(path), "main")).content
    await support.push(gitlab, support.DAY1, branch="main", file=path, content=header + lark_text)
    page = await exporting.get("/export/metrics", headers={"Authorization": "Bearer bridge-token"})
    series = _series(page.text)
    [(info, generation)] = series["wingman_export_info"]
    clusters = series["wingman_export_cluster"]
    assert info["clusters"] == str(len(clusters)) and info["format"] == "1"
    assert info["strip_prefix"] == "ocp4-"
    lark = next(labels for labels, _ in clusters if labels["name"] == "ocp4-prod-lark-site1")
    assert (lark["site"], lark["kind"], lark["env"]) == ("site1", "tenant", "prod")
    assert lark["drift"] in {"in_sync", "drifted", "unknown", "not_linked"}
    assert int(lark["nodepools"]) > 0 and int(lark["nodes"]) >= 0
    assert (lark["flavor"], lark["flavor_version"]) == ("agent-baseline", "1.0.0")
    assert all(value == generation for _, value in clusters)
    assert len(series["wingman_export_cluster_document"]) == int(info["cluster_documents"])


async def test_an_unchanged_repo_exports_byte_identical_documents(
    exporting: httpx.AsyncClient,
) -> None:
    bearer = {"Authorization": "Bearer bridge-token"}
    first = _series((await exporting.get("/export/metrics", headers=bearer)).text)
    second = _series((await exporting.get("/export/metrics", headers=bearer)).text)
    for family in ("cluster_document", "flavor_document", "policy_document", "file_document"):
        name = f"wingman_export_{family}"
        assert [labels for labels, _ in first[name]] == [labels for labels, _ in second[name]]
    assert first["wingman_export_info"][0][1] < second["wingman_export_info"][0][1]
