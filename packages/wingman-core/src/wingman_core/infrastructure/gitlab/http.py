"""The GitLab adapter's HTTP: its client, and sending requests (ADR-0006).

A read is retried on 429, 502, 503, 504 and on transport errors, with
backoff. A write is never retried: a commit or a merge that timed out may
have happened, so it raises AmbiguousWriteError and the caller re-reads.
"""

from __future__ import annotations

import re
from collections.abc import Awaitable, Callable, Mapping
from typing import Final

import httpx

from wingman_core.domain.errors import AmbiguousWriteError, GitUnavailableError
from wingman_core.infrastructure.gitlab.errors import error_from
from wingman_core.infrastructure.gitlab.parse import JSON
from wingman_core.settings import GitLabSettings

Sleep = Callable[[float], Awaitable[None]]

_PAGE_SIZE: Final = 100
_RETRYABLE_STATUS: Final = frozenset({429, 502, 503, 504})
_MAX_RETRY_AFTER_SECONDS: Final = 10.0
_MOVED_PROJECT: Final = re.compile(r"/api/v4/projects/([0-9]+)$")


def build_client(
    settings: GitLabSettings, *, transport: httpx.AsyncBaseTransport | None = None
) -> httpx.AsyncClient:
    """An AsyncClient for ``<url>/api/v4`` with the token, timeouts and TLS settings.

    The token goes in the ``PRIVATE-TOKEN`` header, never the URL, so it cannot
    leak into an error message or an access log.
    """
    return httpx.AsyncClient(
        base_url=f"{str(settings.url).rstrip('/')}/api/v4",
        headers={"PRIVATE-TOKEN": settings.token.get_secret_value(), "Accept": "application/json"},
        timeout=httpx.Timeout(
            connect=settings.connect_timeout_seconds,
            read=settings.read_timeout_seconds,
            write=settings.read_timeout_seconds,
            pool=settings.connect_timeout_seconds,
        ),
        verify=settings.verify_tls,
        transport=transport,
        follow_redirects=False,
    )


class GitLabHttp:
    """Sends the adapter's requests: reads retried with backoff, writes exactly once."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        sleep: Sleep,
        read_attempts: int,
        backoff_seconds: float,
    ) -> None:
        """Send through ``client``, retrying a read ``read_attempts`` times in all."""
        self._client = client
        self._sleep = sleep
        self._read_attempts = read_attempts
        self._backoff = backoff_seconds

    async def get(self, path: str, params: Mapping[str, str] | None = None) -> JSON:
        """The JSON ``GET path`` answers, read as :meth:`read` reads."""
        response = await self.read("GET", path, params or {})
        return response.json()

    async def get_pages(
        self, path: str, params: Mapping[str, str], *, limit: int | None = None
    ) -> list[JSON]:
        """Follow GitLab's offset pagination (``X-Next-Page``) up to ``limit`` items."""
        items: list[JSON] = []
        page = "1"
        while page:
            response = await self.read(
                "GET", path, {**params, "per_page": str(_PAGE_SIZE), "page": page}
            )
            items.extend(response.json())
            if limit is not None and len(items) >= limit:
                return items[:limit]
            page = response.headers.get("x-next-page", "")
        return items

    async def read(
        self,
        method: str,
        path: str,
        params: Mapping[str, str],
        *,
        follow_moved: bool = False,
        headers: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        """Send a read, retrying transient failures.

        With ``follow_moved``, a 301 for a renamed or moved project is followed
        once (see ``GitLabHttpAdapter.get_project``).
        """
        for attempt in range(1, self._read_attempts + 1):
            last = attempt == self._read_attempts
            try:
                response = await self._client.request(method, path, params=params, headers=headers)
                moved = _moved_project(response) if follow_moved else None
                if moved is not None:
                    response = await self._client.request(method, moved)
            except httpx.TransportError as exc:
                if last:
                    raise GitUnavailableError(
                        f"GitLab unreachable on {method} {path}: {type(exc).__name__}"
                    ) from exc
                await self._sleep(self._backoff * 2 ** (attempt - 1))
                continue
            if response.status_code in _RETRYABLE_STATUS and not last:
                await self._sleep(_retry_delay(response, self._backoff * 2 ** (attempt - 1)))
                continue
            if response.is_success:
                return response
            raise error_from(response, writing=False)
        raise AssertionError(
            "unreachable: the last attempt always returns or raises"
        )  # pragma: no cover

    async def write(
        self, method: str, path: str, body: Mapping[str, JSON], *, merging: bool = False
    ) -> JSON:
        """Send a write exactly once (ADR-0006)."""
        try:
            response = await self._client.request(method, path, json=body)
        except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
            raise GitUnavailableError(
                f"GitLab unreachable on {method} {path}: {type(exc).__name__}"
            ) from exc
        except httpx.TransportError as exc:
            raise AmbiguousWriteError(
                f"{method} {path} failed after it was sent ({type(exc).__name__}); "
                "re-read before retrying"
            ) from exc
        if response.is_success:
            return response.json()
        raise error_from(response, writing=True, merging=merging)


def _retry_delay(response: httpx.Response, default: float) -> float:
    try:
        return min(float(response.headers.get("retry-after", default)), _MAX_RETRY_AFTER_SECONDS)
    except ValueError:
        return default


def _moved_project(response: httpx.Response) -> str | None:
    """``/projects/<id>`` when a 301 answers for a renamed or moved project, else ``None``.

    Only the id is taken from the ``Location``; the request goes to this
    client's own GitLab, so the token never travels to a host a response names
    (behind a proxy GitLab may also name its external URL there).
    """
    if response.status_code != 301:
        return None
    found = _MOVED_PROJECT.search(httpx.URL(response.headers.get("location", "")).path)
    return f"/projects/{found[1]}" if found else None
