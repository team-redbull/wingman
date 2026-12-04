"""One manager's servers (a KV cluster's VMs, ADR-0074): the paged read, its cache and the fake."""

from __future__ import annotations

import copy
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any
from urllib.parse import parse_qs

import httpx
import pytest
from prometheus_client import CollectorRegistry

from wingman_core.infrastructure.cache import TtlCache
from wingman_core.observability.metrics import WingmanMetrics
from wingman_day1.domain.errors import ServerScanDeniedError, ServerScanUnavailableError
from wingman_day1.domain.servers import (
    MANAGER_SERVERS_LIMIT,
    ManagedServer,
    ManagerServers,
    ServerDetail,
    ServerRow,
)
from wingman_day1.integrations.server_scan.infrastructure.adapter import (
    PAGE_SIZE,
    HttpServerInventory,
)
from wingman_day1.integrations.server_scan.infrastructure.cached import CachedServerInventory
from wingman_day1.integrations.server_scan.infrastructure.fake import (
    FakeServerInventory,
    default_vms_file,
    load_vms,
)

MANAGER = "mgr_kubevirt_ocp4-prod-kv-site1-az1-a"
# One item as server-scan's GET /api/v1/servers answers it (its ServerSummary).
ITEM: dict[str, Any] = {
    "id": "srv_00000000000000000000000000009a01",
    "name": "ocp-c200-kv32-site1-a7k2m9qd",
    "vendor": "kubevirt",
    "model": "KubeVirt VirtualMachine",
    "site_id": "site1",
    "manager_id": MANAGER,
    "source_provider": "KUBEVIRT",
    "classification": {"installation_type": "HOSTED_CLUSTER", "classification_version": 0},
    "health": {"overall": "WARNING", "memory": "WARNING"},
    "maintenance": {"enabled": True, "reason": "test", "created_by": "dev"},
    "openshift": {
        "lifecycle_state": "INSTALLED",
        "cluster_name": "ocp4-prod-heron-site1",
        "mce_name": "ocp4-prod-mce-site1-a",
        "reported_name": None,
        "contested_with": "ocp4-prod-owl-site1",
    },
    "connectivity": {"facts": {"fabric_paths_total": 0}},
    "last_seen_at": "2026-12-04T06:00:02Z",
    "stale": False,
    "reachable": True,
    "unreachable_since": None,
    "unreachable_reason": None,
    "unreachable_detail": None,
    "updated_at": "2026-12-04T06:00:02Z",
}
PARSED = ManagedServer(
    id="srv_00000000000000000000000000009a01",
    name="ocp-c200-kv32-site1-a7k2m9qd",
    manager_id=MANAGER,
    state="INSTALLED",
    health="WARNING",
    site="site1",
    cluster_name="ocp4-prod-heron-site1",
    mce="ocp4-prod-mce-site1-a",
    contested_with="ocp4-prod-owl-site1",
    maintenance=True,
    stale=False,
    reachable=True,
    last_seen_at=datetime(2026, 12, 4, 6, 0, 2, tzinfo=UTC),
    node_name=None,
)

Handler = Callable[[httpx.Request], httpx.Response]


def make(
    handler: Handler, *, metrics: WingmanMetrics | None = None
) -> tuple[HttpServerInventory, list[httpx.Request]]:
    requests: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return handler(request)

    inventory = HttpServerInventory(
        base_url="http://server-scan-api.inventory.svc:8000",
        token="viewer",
        metrics=metrics,
        transport=httpx.MockTransport(record),
        timer=iter(range(1000)).__next__,
    )
    return inventory, requests


def page(*items: dict[str, Any], cursor: str | None = None) -> dict[str, Any]:
    more = cursor is not None
    info = {"next_cursor": cursor, "has_more": more, "page_size": PAGE_SIZE, "count": None}
    return {"items": list(items), "page": {**info, "count_capped": False}}


def item(n: int, **changes: Any) -> dict[str, Any]:
    raw = copy.deepcopy(ITEM)
    raw.update(id=f"srv_{n:032x}", name=f"ocp-c200-kv8-site1-{n:08x}", **changes)
    return raw


def params(request: httpx.Request) -> dict[str, list[str]]:
    return parse_qs(request.url.query.decode())


async def test_a_manager_s_servers_are_read_with_its_id_and_the_largest_page() -> None:
    inventory, requests = make(lambda _r: httpx.Response(200, json=page(ITEM)))
    assert await inventory.managed_by(MANAGER) == ManagerServers(MANAGER, (PARSED,), False)
    (request,) = requests
    assert request.url.path == "/api/v1/servers"
    assert params(request) == {"manager_id": [MANAGER], "page_size": [str(PAGE_SIZE)]}
    assert request.headers["authorization"] == "Bearer viewer"


async def test_every_page_is_read_by_its_cursor() -> None:
    pages = {
        None: page(item(1), cursor="c2"),
        "c2": page(item(2), cursor="c3"),
        "c3": page(item(3)),
    }

    def answer(request: httpx.Request) -> httpx.Response:
        cursor = params(request).get("cursor", [None])[0]
        return httpx.Response(200, json=pages[cursor])

    inventory, requests = make(answer)
    read = await inventory.managed_by(MANAGER)
    assert [s.id for s in read.servers] == [f"srv_{n:032x}" for n in (1, 2, 3)]
    assert not read.truncated
    assert [params(r).get("cursor") for r in requests] == [None, ["c2"], ["c3"]]


async def test_a_manager_with_no_server_is_an_empty_answer() -> None:
    inventory, _ = make(lambda _r: httpx.Response(200, json=page()))
    assert await inventory.managed_by("mgr_kubevirt_nobody") == ManagerServers(
        "mgr_kubevirt_nobody", (), False
    )


async def test_the_read_stops_at_the_limit_and_says_it_was_truncated() -> None:
    full = [item(n) for n in range(PAGE_SIZE)]
    inventory, requests = make(lambda _r: httpx.Response(200, json=page(*full, cursor="more")))
    read = await inventory.managed_by(MANAGER)
    assert len(read.servers) == MANAGER_SERVERS_LIMIT
    assert read.truncated
    assert len(requests) == MANAGER_SERVERS_LIMIT // PAGE_SIZE


async def test_a_run_of_empty_pages_still_stops() -> None:
    inventory, requests = make(lambda _r: httpx.Response(200, json=page(cursor="again")))
    read = await inventory.managed_by(MANAGER)
    assert (read.servers, read.truncated) == ((), True)
    assert len(requests) == MANAGER_SERVERS_LIMIT // PAGE_SIZE


async def test_the_node_a_vm_runs_on_is_read_when_the_list_carries_it() -> None:
    running = item(7, vm_host={"cluster_name": "ocp4-prod-kv-site1-az1-a", "node_name": "kv-0"})
    inventory, _ = make(lambda _r: httpx.Response(200, json=page(running)))
    (server,) = (await inventory.managed_by(MANAGER)).servers
    assert server.node_name == "kv-0"


@pytest.mark.parametrize(
    ("status", "body", "error"),
    [
        (500, {}, ServerScanUnavailableError),
        (401, {}, ServerScanDeniedError),
        (403, {}, ServerScanDeniedError),
        (422, {"code": "UNKNOWN_FILTER"}, ServerScanUnavailableError),
        (
            200,
            {"items": [{"id": "srv_x"}], "page": {"has_more": False}},
            ServerScanUnavailableError,
        ),
        (
            200,
            {"items": [], "page": {"has_more": True, "next_cursor": None}},
            ServerScanUnavailableError,
        ),
        (200, {"items": []}, ServerScanUnavailableError),
    ],
)
async def test_a_list_that_cannot_be_read_is_unavailable_never_empty(
    status: int, body: object, error: type[Exception]
) -> None:
    inventory, _ = make(lambda _r: httpx.Response(status, json=body))
    with pytest.raises(error):
        await inventory.managed_by(MANAGER)


async def test_a_page_that_fails_after_the_first_fails_the_read() -> None:
    def answer(request: httpx.Request) -> httpx.Response:
        if "cursor" in params(request):
            raise httpx.ConnectError("gone")
        return httpx.Response(200, json=page(item(1), cursor="c2"))

    inventory, _ = make(answer)
    with pytest.raises(ServerScanUnavailableError, match="unreachable"):
        await inventory.managed_by(MANAGER)


async def test_each_page_is_counted_with_its_own_operation() -> None:
    metrics = WingmanMetrics(CollectorRegistry(), component="day1", version="t", commit="t")
    pages = {None: page(item(1), cursor="c2"), "c2": page(item(2))}

    def answer(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=pages[params(request).get("cursor", [None])[0]])

    inventory, _ = make(answer, metrics=metrics)
    await inventory.managed_by(MANAGER)
    labels = {"dependency": "server_scan", "operation": "list_manager_servers", "outcome": "ok"}
    assert metrics.registry.get_sample_value("wingman_dependency_requests_total", labels) == 2


class CountingInventory:
    def __init__(self) -> None:
        self.reads: list[str] = []
        self.fail = False

    async def rows(self) -> list[ServerRow]:
        return []

    async def server(self, server_id: str) -> ServerDetail:
        return ServerDetail(server_id, "n", None)

    async def managed_by(self, manager_id: str) -> ManagerServers:
        self.reads.append(manager_id)
        if self.fail:
            raise ServerScanUnavailableError("down")
        return ManagerServers(manager_id, (PARSED,))


async def test_the_cache_keeps_each_manager_s_servers_apart_for_its_ttl() -> None:
    inner = CountingInventory()
    cached = CachedServerInventory(inner, TtlCache(), ttl=30)
    assert (await cached.managed_by("a")).manager_id == "a"
    assert (await cached.managed_by("a")).manager_id == "a"
    assert (await cached.managed_by("b")).manager_id == "b"
    assert inner.reads == ["a", "b"]


async def test_a_failed_manager_read_is_not_cached() -> None:
    inner = CountingInventory()
    inner.fail = True
    cached = CachedServerInventory(inner, TtlCache(), ttl=30)
    with pytest.raises(ServerScanUnavailableError):
        await cached.managed_by("a")
    inner.fail = False
    assert (await cached.managed_by("a")).servers == (PARSED,)


async def test_the_fake_answers_each_manager_s_vms_from_the_dev_fixture() -> None:
    vms = load_vms(default_vms_file())
    fake = FakeServerInventory(vms=vms)
    a = await fake.managed_by("mgr_kubevirt_ocp4-prod-kv-site1-az1-a")
    b = await fake.managed_by("mgr_kubevirt_prod-kv-site1-az1-b")
    assert (len(a.servers), len(b.servers)) == (14, 5)
    assert [s.name for s in a.servers] == sorted(s.name for s in a.servers)
    assert (await fake.managed_by("mgr_kubevirt_nobody")).servers == ()
    assert fake.manager_reads[-1] == "mgr_kubevirt_nobody"
    assert await fake.rows() == []


async def test_the_fake_truncates_at_the_limit_and_fails_when_down() -> None:
    many = [replace(PARSED, id=f"srv_{n}") for n in range(MANAGER_SERVERS_LIMIT + 1)]
    fake = FakeServerInventory(vms=many)
    read = await fake.managed_by(MANAGER)
    assert (len(read.servers), read.truncated) == (MANAGER_SERVERS_LIMIT, True)
    fake.unavailable = True
    with pytest.raises(ServerScanUnavailableError):
        await fake.managed_by(MANAGER)
