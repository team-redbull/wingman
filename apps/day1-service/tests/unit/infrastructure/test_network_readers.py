"""Reading another network's series (ADR-0081): Thanos and the export page, against a local fake."""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import httpx
import pytest

from wingman_day1.api.v1.network_export import render
from wingman_day1.domain.handoff.families import FAMILIES, PREFIX
from wingman_day1.domain.handoff.sources import ImportMode, ImportReadError, ImportSource
from wingman_day1.infrastructure.fakes.network_series import example_copy
from wingman_day1.infrastructure.networks.readers import (
    DirectReader,
    ThanosReader,
    reader_for,
)

NOW = dt.datetime(2026, 12, 21, 12, 0, tzinfo=dt.UTC)
THANOS = ImportSource(network="network2", url="https://thanos.test:9091/", max_age_seconds=900)
DIRECT = ImportSource(
    network="network2", url="https://wingman.test/export/metrics", mode=ImportMode.DIRECT
)


def _page() -> str:
    return render(example_copy()).decode()


def _vector(result: list[dict[str, object]]) -> dict[str, object]:
    return {"status": "success", "data": {"resultType": "vector", "result": result}}


async def test_thanos_asks_the_newest_sample_of_each_series_without_the_bridges_labels() -> None:
    asked: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        family = request.url.params["query"].split(PREFIX)[1].split("{")[0]
        metric = {"__name__": PREFIX + family, "name": "x"} if family == "cluster" else {}
        return httpx.Response(200, json=_vector([{"metric": metric, "value": [0, "42"]}]))

    reader = ThanosReader(THANOS, transport=httpx.MockTransport(answer))
    found = await reader.fetch(FAMILIES, prefix=PREFIX, now=NOW)
    await reader.aclose()
    assert set(found) == set(FAMILIES)
    assert found["cluster"][0].value == 42
    first = asked[0]
    assert first.url.path == "/api/v1/query"
    assert first.url.params["query"] == (
        "max by (format, clusters, sites, cluster_documents, flavor_documents, policy_documents, "
        "file_documents, strip_prefix) "
        '(last_over_time(wingman_export_info{network="network2"}[900s]))'
    )
    assert first.url.params["time"] == f"{NOW.timestamp():.3f}"
    assert first.url.params["partial_response"] == "false"


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(503, text="querier down"),
        httpx.Response(200, text="<html>login</html>"),
        httpx.Response(200, json={"status": "error", "error": "bad query"}),
        httpx.Response(200, json=_vector([{"metric": {}, "value": [0]}])),
        httpx.Response(302, headers={"Location": "https://elsewhere.test/"}),
    ],
)
async def test_a_thanos_answer_that_is_not_a_vector_is_a_read_error(
    response: httpx.Response,
) -> None:
    reader = ThanosReader(THANOS, transport=httpx.MockTransport(lambda _: response))
    with pytest.raises(ImportReadError):
        await reader.fetch(FAMILIES, prefix=PREFIX, now=NOW)


async def test_direct_reads_every_family_from_one_page() -> None:
    reads: list[httpx.Request] = []

    def page(request: httpx.Request) -> httpx.Response:
        reads.append(request)
        return httpx.Response(200, text=_page())

    found = await DirectReader(DIRECT, transport=httpx.MockTransport(page)).fetch(
        FAMILIES, prefix=PREFIX, now=NOW
    )
    assert len(reads) == 1
    assert len(found["cluster"]) == 2
    assert found["info"][0].labels["clusters"] == "2"


@pytest.mark.parametrize(
    "response",
    [httpx.Response(401, text="no token"), httpx.Response(200, text="not { the text format")],
)
async def test_a_page_that_cannot_be_read_is_a_read_error(response: httpx.Response) -> None:
    reader = DirectReader(DIRECT, transport=httpx.MockTransport(lambda _: response))
    with pytest.raises(ImportReadError):
        await reader.fetch(FAMILIES, prefix=PREFIX, now=NOW)


async def test_the_token_file_is_sent_as_a_bearer_and_a_missing_one_is_a_read_error(
    tmp_path: Path,
) -> None:
    token = tmp_path / "token"
    token.write_text("s3cret\n")
    seen: list[str] = []

    def page(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers.get("authorization", ""))
        return httpx.Response(200, text=_page())

    source = ImportSource(
        network="n2", url=DIRECT.url, mode=ImportMode.DIRECT, token_file=str(token)
    )
    await reader_for(source, transport=httpx.MockTransport(page)).fetch(
        FAMILIES, prefix=PREFIX, now=NOW
    )
    assert seen == ["Bearer s3cret"]
    with pytest.raises(ImportReadError, match="cannot read token_file"):
        reader_for(ImportSource(network="n2", url=DIRECT.url, token_file=str(tmp_path / "none")))
    with pytest.raises(ImportReadError, match="cannot load ca_file"):
        reader_for(ImportSource(network="n2", url=DIRECT.url, ca_file=str(tmp_path / "none")))


async def test_a_network_that_does_not_answer_is_a_read_error() -> None:
    def refused(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    reader = reader_for(DIRECT, transport=httpx.MockTransport(refused))
    with pytest.raises(ImportReadError, match="ConnectError"):
        await reader.fetch(FAMILIES, prefix=PREFIX, now=NOW)
