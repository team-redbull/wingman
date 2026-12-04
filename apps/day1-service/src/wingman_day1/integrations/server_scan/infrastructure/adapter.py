"""HttpServerInventory: server-scan's fleet and one server, over httpx (ADR-0038).

Read only. Day1 presents a viewer token (``Authorization: Bearer``) on every
read, or none for an instance that runs with auth off. The fleet is one
read, ``GET /api/v1/servers/rows`` (about 250 KB gzipped for 3,000 servers);
its weak ``ETag`` goes back as ``If-None-Match``, so an unchanged fleet costs
a 304 and no download. One server is ``GET /api/v1/servers/{id}``, read
fresh for the uninstall's check. One manager's servers (a KV cluster's VMs,
ADR-0074) are ``GET /api/v1/servers?manager_id=``, page after page of
server-scan's largest page until it says there are no more, or until
``MANAGER_SERVERS_LIMIT``.

Any failure is ``ServerScanUnavailableError`` (``ServerScanDeniedError`` when
server-scan refuses the token): nodes are then unknown, never "none"
(ADR-0004). The answers are read by ``parse``.

What it follows upstream, and at which version: docs/integrations/server-scan.yaml.
"""

from __future__ import annotations

import time
from collections.abc import Mapping
from typing import Final
from urllib.parse import quote

import httpx

from wingman_core.observability.metrics import Dependency, WingmanMetrics
from wingman_day1.domain.errors import (
    ServerNotFoundError,
    ServerScanDeniedError,
    ServerScanUnavailableError,
)
from wingman_day1.domain.servers import (
    MANAGER_SERVERS_LIMIT,
    ManagedServer,
    ManagerServers,
    ServerDetail,
    ServerRow,
)
from wingman_day1.infrastructure.http import json_client
from wingman_day1.infrastructure.observed import Observer, ServerScanOperation, Timer
from wingman_day1.integrations.server_scan.infrastructure.parse import (
    fleet_rows,
    server_detail,
    server_page,
)

ROWS_PATH: Final = "/api/v1/servers/rows"
SERVER_PATH: Final = "/api/v1/servers/{id}"
LIST_PATH: Final = "/api/v1/servers"
PAGE_SIZE: Final = 200
"""server-scan's largest page (its default ``max_page_size``)."""
MAX_PAGES: Final = MANAGER_SERVERS_LIMIT // PAGE_SIZE
"""Enough pages for the limit; a run of short pages still stops here, as truncated."""


class HttpServerInventory:
    """A ``ServerInventory`` over server-scan's REST API."""

    def __init__(
        self,
        *,
        base_url: str,
        token: str = "",
        verify: bool | str = True,
        timeout_seconds: float = 10.0,
        metrics: WingmanMetrics | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timer: Timer = time.perf_counter,
    ) -> None:
        """Read server-scan at ``base_url``; an empty ``token`` sends no Authorization header.

        ``verify`` is ``True``/``False`` or a CA bundle path (read now, so a
        missing bundle stops start-up); ``transport`` is for tests.
        """
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        self._observer = Observer(Dependency.SERVER_SCAN, metrics, timer=timer)
        self._client = json_client(
            base_url=base_url,
            verify=verify,
            timeout_seconds=timeout_seconds,
            transport=transport,
            headers=headers,
        )
        self._etag: str | None = None
        self._rows: tuple[ServerRow, ...] | None = None
        """The last fleet read, answered again when server-scan says ``304``."""

    async def aclose(self) -> None:
        """Close the HTTP client."""
        await self._client.aclose()

    async def rows(self) -> list[ServerRow]:
        """See ServerInventory.rows."""
        read = await self._observer.call(ServerScanOperation.LIST_SERVER_ROWS, self._read_rows())
        return list(read)

    async def server(self, server_id: str) -> ServerDetail:
        """See ServerInventory.server."""
        return await self._observer.call(ServerScanOperation.GET_SERVER, self._server(server_id))

    async def managed_by(self, manager_id: str) -> ManagerServers:
        """See ServerInventory.managed_by: each page is one call, ``MAX_PAGES`` at most."""
        servers: list[ManagedServer] = []
        cursor: str | None = None
        for _ in range(MAX_PAGES):
            page, cursor = await self._observer.call(
                ServerScanOperation.LIST_MANAGER_SERVERS, self._page(manager_id, cursor)
            )
            servers.extend(page)
            if cursor is None or len(servers) >= MANAGER_SERVERS_LIMIT:
                break
        truncated = cursor is not None or len(servers) > MANAGER_SERVERS_LIMIT
        return ManagerServers(manager_id, tuple(servers[:MANAGER_SERVERS_LIMIT]), truncated)

    async def _page(
        self, manager_id: str, cursor: str | None
    ) -> tuple[tuple[ManagedServer, ...], str | None]:
        what = f"listing the servers of {manager_id}"
        params = {"manager_id": manager_id, "page_size": str(PAGE_SIZE)}
        if cursor is not None:
            params["cursor"] = cursor
        response = await self._get(LIST_PATH, what=what, params=params)
        _check(response, what=what)
        try:
            return server_page(response.json())
        except (ValueError, KeyError, TypeError) as exc:
            raise ServerScanUnavailableError(
                f"server-scan returned a malformed server list for {manager_id}"
            ) from exc

    async def _read_rows(self) -> tuple[ServerRow, ...]:
        what = "listing servers"
        last = self._rows
        headers = {"If-None-Match": self._etag} if self._etag and last is not None else {}
        response = await self._get(ROWS_PATH, what=what, headers=headers)
        if response.status_code == 304 and last is not None:
            return last
        _check(response, what=what)
        try:
            rows = fleet_rows(response.json())
        except (ValueError, KeyError, TypeError) as exc:
            raise ServerScanUnavailableError("server-scan returned malformed server rows") from exc
        self._etag = response.headers.get("etag")
        self._rows = rows
        return rows

    async def _server(self, server_id: str) -> ServerDetail:
        what = f"reading server {server_id}"
        response = await self._get(SERVER_PATH.format(id=quote(server_id, safe="")), what=what)
        if response.status_code == 404:
            raise ServerNotFoundError(f"server-scan has no server {server_id!r}")
        _check(response, what=what)
        try:
            return server_detail(response.json())
        except (ValueError, KeyError, TypeError) as exc:
            raise ServerScanUnavailableError(
                f"server-scan returned a malformed server {server_id}"
            ) from exc

    async def _get(
        self,
        path: str,
        *,
        what: str,
        headers: Mapping[str, str] | None = None,
        params: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        """``GET path``; server-scan not reached is ``ServerScanUnavailableError``."""
        try:
            return await self._client.get(path, headers=headers, params=params)
        except httpx.TransportError as exc:
            raise ServerScanUnavailableError(
                f"server-scan unreachable {what}: {type(exc).__name__}"
            ) from exc


def _check(response: httpx.Response, *, what: str) -> None:
    """Anything but a 200 is an error; a refused token names its setting."""
    status = response.status_code
    if status in (401, 403):
        raise ServerScanDeniedError(
            f"server-scan refused Wingman's token ({status}) {what}: check SERVER_SCAN_TOKEN"
        )
    if status != 200:
        raise ServerScanUnavailableError(f"server-scan answered {status} {what}")
