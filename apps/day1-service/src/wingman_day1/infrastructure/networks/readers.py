"""Reading another network's exported series (ADR-0081): Thanos, the export page, or a carried file.

``ThanosReader`` runs one instant query per family,
``max by (<labels>) (last_over_time(<family>{<label>="<network>"}[<max_age>]))``:
the newest sample of each series in the window, without the bridge's and
Prometheus' own labels or the HA replicas' twins, and with no dependence on
the 5-minute lookback. ``DirectReader`` reads the other install's
``/export/metrics`` page once. GET only; a redirect is never followed. Each
run builds its client, so a rotated token file is read again. ``FileReader``
reads that same page from disk, for networks with no route between them.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import math
import ssl
import zlib
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Final

import httpx
from prometheus_client.parser import text_string_to_metric_families

from wingman_day1.domain.handoff.families import Sample
from wingman_day1.domain.handoff.sources import ImportMode, ImportReadError, ImportSource
from wingman_day1.ports.networks import SeriesReader

QUERY_PATH: Final = "/api/v1/query"
USER_AGENT: Final = "wingman-network-import"
GZIP_MAGIC: Final = b"\x1f\x8b"
MAX_PAGE_BYTES: Final = 128 * 1024 * 1024
"""The most a gzipped page may unpack to; a real one is a few MB."""


def _client(source: ImportSource, transport: httpx.AsyncBaseTransport | None) -> httpx.AsyncClient:
    """A client with the source's token, CA and deadline; ``ImportReadError`` if one fails."""
    headers = {"User-Agent": USER_AGENT}
    if source.token_file:
        try:
            token = Path(source.token_file).read_text(encoding="utf-8").strip()
        except OSError as exc:
            raise ImportReadError(f"cannot read token_file {source.token_file}: {exc}") from exc
        headers["Authorization"] = f"Bearer {token}"
    verify: bool | ssl.SSLContext = True
    if source.insecure_skip_tls_verify:
        verify = False
    elif source.ca_file:
        try:
            verify = ssl.create_default_context(cafile=source.ca_file)
        except (ssl.SSLError, OSError) as exc:
            raise ImportReadError(f"cannot load ca_file {source.ca_file}: {exc}") from exc
    return httpx.AsyncClient(
        headers=headers,
        timeout=httpx.Timeout(source.timeout_seconds),
        verify=verify,
        follow_redirects=False,
        transport=transport,
    )


async def _get(client: httpx.AsyncClient, url: str, what: str, **params: str) -> httpx.Response:
    try:
        response = await client.get(url, params=params or None)
    except httpx.HTTPError as exc:
        raise ImportReadError(f"{what} failed: {type(exc).__name__}: {exc}") from exc
    if response.status_code != 200:
        raise ImportReadError(f"{what} answered HTTP {response.status_code}: {response.text[:300]}")
    return response


def _vector(body: Any, family: str) -> list[Sample]:
    """The samples of a Prometheus instant-query answer; non-finite values are dropped."""
    data = body.get("data") if isinstance(body, dict) else None
    if (
        not isinstance(body, dict)
        or body.get("status") != "success"
        or not isinstance(data, dict)
        or data.get("resultType") != "vector"
        or not isinstance(data.get("result"), list)
    ):
        raise ImportReadError(f"query {family} did not return a vector: {str(body)[:300]}")
    samples: list[Sample] = []
    for item in data["result"]:
        try:
            value = float(item["value"][1])
            labels = {str(k): str(v) for k, v in (item.get("metric") or {}).items()}
        except (KeyError, IndexError, TypeError, ValueError, AttributeError) as exc:
            raise ImportReadError(f"query {family} returned a malformed sample") from exc
        if math.isfinite(value):
            samples.append(Sample(labels=labels, value=value))
    return samples


def _page(
    text: str, families: Mapping[str, Sequence[str]], *, prefix: str, what: str
) -> dict[str, list[Sample]]:
    """Every family's samples from one export page; ``ImportReadError`` when it is not one."""
    found: dict[str, list[Sample]] = {family: [] for family in families}
    try:
        for metric in text_string_to_metric_families(text):
            family = metric.name.removeprefix(prefix)
            if not metric.name.startswith(prefix) or family not in found:
                continue
            found[family].extend(
                Sample(labels=dict(s.labels), value=s.value)
                for s in metric.samples
                if math.isfinite(s.value)
            )
    except ValueError as exc:
        raise ImportReadError(f"{what} is not Prometheus text: {exc}") from exc
    return found


class ThanosReader:
    """Reads the forwarded series from a Thanos querier (or a Prometheus) by instant queries."""

    def __init__(
        self, source: ImportSource, *, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        """Prepare the client (``source.url`` is the querier)."""
        self._source = source
        self._client = _client(source, transport)
        self._base = source.url.rstrip("/")

    def query(self, family: str, labels: Sequence[str], *, prefix: str) -> str:
        """The PromQL of one family: the newest sample of each series within ``max_age``."""
        selector = f'{self._source.network_label}="{self._source.network}"'
        window = f"{self._source.max_age_seconds}s"
        series = f"{prefix}{family}{{{selector}}}"
        return f"max by ({', '.join(labels)}) (last_over_time({series}[{window}]))"

    async def fetch(
        self, families: Mapping[str, Sequence[str]], *, prefix: str, now: dt.datetime
    ) -> dict[str, list[Sample]]:
        """See SeriesReader.fetch: one query per family at ``now``."""
        at = f"{now.astimezone(dt.UTC).timestamp():.3f}"
        found: dict[str, list[Sample]] = {}
        for family, labels in families.items():
            response = await _get(
                self._client,
                self._base + QUERY_PATH,
                f"query {family}",
                query=self.query(family, labels, prefix=prefix),
                time=at,
                partial_response="false",
            )
            try:
                body = response.json()
            except ValueError as exc:
                raise ImportReadError(
                    f"query {family} answered a page that is not JSON: {response.text[:200]}"
                ) from exc
            found[family] = _vector(body, family)
        return found

    async def aclose(self) -> None:
        """See SeriesReader.aclose."""
        await self._client.aclose()


class DirectReader:
    """Reads the other install's ``/export/metrics`` page itself (tests, or a reachable network)."""

    def __init__(
        self, source: ImportSource, *, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        """Prepare the client (``source.url`` is the export page)."""
        self._client = _client(source, transport)
        self._url = source.url

    async def fetch(
        self, families: Mapping[str, Sequence[str]], *, prefix: str, now: dt.datetime
    ) -> dict[str, list[Sample]]:
        """See SeriesReader.fetch: every family from one read of the page."""
        response = await _get(self._client, self._url, f"GET {self._url}")
        return _page(response.text, families, prefix=prefix, what=self._url)

    async def aclose(self) -> None:
        """See SeriesReader.aclose."""
        await self._client.aclose()


def _carried_file(path: Path) -> Path:
    """The page at ``path``: itself, or the one file of a mounted ConfigMap's directory.

    Whatever name it was carried under is fine, so the ConfigMap's key is not a
    setting; two files would leave it open which one is meant.
    """
    if not path.is_dir():
        if path.is_file():
            return path
        raise ImportReadError(f"no file has been carried over yet: {path} does not exist")
    found = sorted(p for p in path.iterdir() if not p.name.startswith(".") and p.is_file())
    if not found:
        raise ImportReadError(
            f"no file has been carried over yet: {path} is empty "
            "(the ConfigMap is missing or empty)"
        )
    if len(found) > 1:
        names = ", ".join(p.name for p in found[:5])
        raise ImportReadError(f"{path} holds {len(found)} files ({names}): keep the newest only")
    return found[0]


def _unpacked(data: bytes, what: str) -> bytes:
    """``data``, unpacked when it is gzip: a ConfigMap holds at most 1 MiB."""
    if not data.startswith(GZIP_MAGIC):
        return data
    unpack = zlib.decompressobj(wbits=31)
    try:
        page = unpack.decompress(data, MAX_PAGE_BYTES)
    except zlib.error as exc:
        raise ImportReadError(f"{what} is not a readable gzip file: {exc}") from exc
    if not unpack.eof:
        raise ImportReadError(f"{what} is cut short, or unpacks to over {MAX_PAGE_BYTES} bytes")
    return page


class FileReader:
    """Reads an export page carried over by hand, for networks with no route between them."""

    def __init__(self, source: ImportSource) -> None:
        """``source.file`` is the page (plain or gzip), or the directory holding it alone."""
        self._path = Path(source.file)

    async def fetch(
        self, families: Mapping[str, Sequence[str]], *, prefix: str, now: dt.datetime
    ) -> dict[str, list[Sample]]:
        """See SeriesReader.fetch: every family from the file as it is now."""
        return await asyncio.to_thread(self._read, families, prefix)

    def _read(self, families: Mapping[str, Sequence[str]], prefix: str) -> dict[str, list[Sample]]:
        try:
            path = _carried_file(self._path)
            data = path.read_bytes()
        except OSError as exc:
            raise ImportReadError(f"cannot read {self._path}: {exc}") from exc
        try:
            # -sig: a file that passed through a Windows editor may start with a BOM
            text = _unpacked(data, str(path)).decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ImportReadError(f"{path} is not UTF-8 text: {exc.reason}") from exc
        return _page(text, families, prefix=prefix, what=str(path))

    async def aclose(self) -> None:
        """See SeriesReader.aclose: nothing is held open."""


def reader_for(
    source: ImportSource, *, transport: httpx.AsyncBaseTransport | None = None
) -> SeriesReader:
    """The reader ``source.mode`` names; ``ImportReadError`` when its token or CA does not load."""
    if source.mode is ImportMode.FILE:
        return FileReader(source)
    if source.mode is ImportMode.DIRECT:
        return DirectReader(source, transport=transport)
    return ThanosReader(source, transport=transport)
