"""HttpDay1Flavors against day1's flavor-addons and freezes answers (MockTransport), metrics."""

from __future__ import annotations

import datetime as dt
from collections.abc import Callable

import httpx
import pytest
from prometheus_client import CollectorRegistry

from wingman_core.domain.freezes import Freeze
from wingman_core.domain.users import Role, User
from wingman_core.observability.metrics import WingmanMetrics
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.errors import Day1UnavailableError
from wingman_day2.domain.flavors import FlavorAddons
from wingman_day2.infrastructure.day1_service import HttpDay1Flavors

HERZI = ClusterRef.parse("hosted:site1:prod:ocp4-prod-mce-site1-a:ocp4-prod-herzi-site1")
JANE = User("jane", Role.ADMIN)
GOLD = {
    "cluster": HERZI.name,
    "flavor": "gold",
    "version": "3",
    "addons": [
        {"team": "redbull", "name": "cluster-roles", "version": "main"},
        {"team": "lynx", "name": "grafana", "version": "1.2.0"},
    ],
    "error": None,
}

Handler = Callable[[httpx.Request], httpx.Response]


def client(
    handler: Handler, metrics: WingmanMetrics | None = None
) -> tuple[HttpDay1Flavors, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    adapter = HttpDay1Flavors(
        base_url="http://wingman-day1:8001/",
        token=lambda user: f"session-of-{user.username}",
        metrics=metrics,
        transport=httpx.MockTransport(record),
        timer=iter([1.0, 1.25]).__next__,
    )
    return adapter, seen


async def test_it_reads_the_clusters_flavor_by_its_folders_in_the_askers_name() -> None:
    adapter, seen = client(lambda _: httpx.Response(200, json=GOLD))
    found = await adapter.flavor_addons(HERZI, as_user=JANE)
    assert found == FlavorAddons(
        HERZI.name, "gold", "3", frozenset({("redbull", "cluster-roles"), ("lynx", "grafana")})
    )
    (request,) = seen
    assert request.url.path == f"/api/day1/clusters/{HERZI.name}/flavor-addons"
    assert dict(request.url.params) == {"site": "site1", "mce": "ocp4-prod-mce-site1-a"}
    assert request.headers["Authorization"] == "Bearer session-of-jane"


async def test_no_flavor_and_an_unknown_one_are_kept_apart() -> None:
    none = {"cluster": HERZI.name, "flavor": None, "version": None, "addons": [], "error": None}
    adapter, _ = client(lambda _: httpx.Response(200, json=none))
    assert (await adapter.flavor_addons(HERZI, as_user=JANE)).addons == frozenset()
    unknown = {**GOLD, "addons": None, "error": "flavor 'gold' v3 is not in the specs repo"}
    adapter, _ = client(lambda _: httpx.Response(200, json=unknown))
    found = await adapter.flavor_addons(HERZI, as_user=JANE)
    assert (found.addons, found.error) == (None, "flavor 'gold' v3 is not in the specs repo")
    assert not found.lists("redbull", "cluster-roles")


def _down(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("refused", request=request)


@pytest.mark.parametrize(
    ("handler", "words"),
    [
        (_down, "unreachable (ConnectError)"),
        (lambda _: httpx.Response(503, json={"code": "GIT_UNAVAILABLE"}), "answered 503"),
        (lambda _: httpx.Response(401, json={"code": "UNAUTHORIZED"}), "answered 401"),
        (lambda _: httpx.Response(200, json={"cluster": HERZI.name}), "could not be read"),
        (lambda _: httpx.Response(200, json={**GOLD, "addons": [{"team": 1}]}), "could not"),
        (lambda _: httpx.Response(200, text="<html>"), "could not be read"),
    ],
)
async def test_any_other_answer_is_day1_unavailable_never_no_flavor(
    handler: Handler, words: str
) -> None:
    adapter, _ = client(handler)
    with pytest.raises(Day1UnavailableError) as raised:
        await adapter.flavor_addons(HERZI, as_user=JANE)
    assert raised.value.detail.startswith(f"day1 reading {HERZI.name}'s flavor: ")
    assert words in raised.value.detail
    assert raised.value.details == {"cluster": HERZI.name, "dependency": "day1"}


def _sample(metrics: WingmanMetrics, name: str, **labels: str) -> float | None:
    return metrics.registry.get_sample_value(name, labels)


async def test_each_call_is_counted_as_a_day1_dependency() -> None:
    ok = WingmanMetrics(CollectorRegistry(), component="day2", version="0", commit="0")
    adapter, _ = client(lambda _: httpx.Response(200, json=GOLD), ok)
    await adapter.flavor_addons(HERZI, as_user=JANE)
    labels = {"dependency": "day1", "operation": "flavor_addons"}
    assert _sample(ok, "wingman_dependency_requests_total", **labels, outcome="ok") == 1
    assert _sample(ok, "wingman_dependency_request_duration_seconds_sum", **labels) == 0.25

    down = WingmanMetrics(CollectorRegistry(), component="day2", version="0", commit="0")
    adapter, _ = client(lambda _: httpx.Response(502), down)
    with pytest.raises(Day1UnavailableError):
        await adapter.flavor_addons(HERZI, as_user=JANE)
    assert _sample(down, "wingman_dependency_requests_total", **labels, outcome="unavailable") == 1


# ── The change freezes (ADR-0079) ───────────────────────────────────────────

BOARD = {
    "now": "2026-12-19T10:00:00Z",
    "freezes": [
        {
            "name": "freeze-site2-incident",
            "reason": "Storage",
            "state": "active",
            "starts": "2026-12-01T00:00:00Z",
            "started_at": "2026-12-01T00:00:00Z",
            "until": "2026-12-31T18:00:00Z",
            "whole_platform": False,
            "sites": ["site2"],
            "mces": ["ocp4-prep-mce-site2-a"],
            "opened_by": "alice",
            "approved_at": None,
            "last_commit_id": "a" * 40,
        }
    ],
    "pending": [],
}


async def test_the_freezes_are_asked_as_the_service_an_admin_whoever_writes() -> None:
    adapter, seen = client(lambda _: httpx.Response(200, json=BOARD))
    assert await adapter.freezes() == [
        Freeze(
            "freeze-site2-incident",
            "Storage",
            dt.datetime(2026, 12, 31, 18, tzinfo=dt.UTC),
            dt.datetime(2026, 12, 1, tzinfo=dt.UTC),
            ("site2",),
            ("ocp4-prep-mce-site2-a",),
        )
    ]
    (request,) = seen
    assert request.url.path == "/api/day1/freezes"
    assert request.headers["Authorization"] == "Bearer session-of-wingman-day2"


@pytest.mark.parametrize(
    "answer",
    [
        {"freezes": None},
        {"freezes": [{**BOARD["freezes"][0], "mces": None}]},  # a viewer's answer
        {"freezes": [{**BOARD["freezes"][0], "until": "2026-12-31T18:00:00"}]},
        {"freezes": [{**BOARD["freezes"][0], "until": None}]},
    ],
)
async def test_an_answer_that_cannot_be_judged_is_day1_unavailable_never_no_freeze(
    answer: object,
) -> None:
    metrics = WingmanMetrics(CollectorRegistry(), component="day2", version="0", commit="0")
    adapter, _ = client(lambda _: httpx.Response(200, json=answer), metrics)
    with pytest.raises(Day1UnavailableError) as raised:
        await adapter.freezes()
    assert raised.value.detail == "day1 reading the change freezes: its answer could not be read"
    labels = {"dependency": "day1", "operation": "freezes", "outcome": "error"}
    assert _sample(metrics, "wingman_dependency_requests_total", **labels) == 1
