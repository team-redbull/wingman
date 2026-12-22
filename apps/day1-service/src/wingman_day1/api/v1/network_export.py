"""``GET /export/metrics``: this network's clusters, flavors and policies for the bridge (ADR-0081).

Mounted only with ``NETWORK_EXPORT_ENABLED``, at the root and outside the
login gate like ``/metrics``: the bridge is a scraper. ``NETWORK_EXPORT_TOKEN``
adds a bearer check. Each scrape is built from the reads the pages share
(ADR-0011): the drift and the live status as ``GET /clusters/{name}/drift``
and ``/status`` answer an admin, the policies as ``GET /policies`` does,
day2's add-ons as day2 answers. The text is rendered off the event loop.
"""

from __future__ import annotations

import asyncio
import hmac
from collections.abc import Iterator
from typing import Final

from fastapi import APIRouter, Request, Response
from prometheus_client.core import GaugeMetricFamily, Metric
from prometheus_client.exposition import CONTENT_TYPE_LATEST, generate_latest
from prometheus_client.registry import Collector, CollectorRegistry

from wingman_core.domain.users import Role, User
from wingman_core.web.errors import Unauthorized
from wingman_day1.api.deps import Context, Day1Context
from wingman_day1.api.v1.cluster_status_schemas import ClusterLiveStatusOut
from wingman_day1.api.v1.policies import list_policies
from wingman_day1.api.v1.schemas import ClusterDriftOut
from wingman_day1.domain.handoff.content import ClusterItem, FileDoc, NetworkCopy, PolicyItem
from wingman_day1.domain.handoff.families import PREFIX, Family, encode
from wingman_day1.domain.status import reasons

router = APIRouter(tags=["networks"])

EXPORTER: Final = User(username="system:wingman-export", role=Role.ADMIN)
"""Whom the export reads the policies as: every answer it carries is an admin's."""


class _Families(Collector):
    """A registry entry that yields the export's families."""

    def __init__(self, families: list[Family]) -> None:
        self._families = families

    def collect(self) -> Iterator[Metric]:
        for family in self._families:
            gauge = GaugeMetricFamily(PREFIX + family.name, family.help, labels=list(family.labels))
            for values, value in family.series:
                gauge.add_metric(list(values), value)
            yield gauge

    def describe(self) -> list[Metric]:
        return []


def render(copy: NetworkCopy) -> bytes:
    """The export page, in the Prometheus text format."""
    registry = CollectorRegistry(auto_describe=False)
    registry.register(_Families(encode(copy)))
    return generate_latest(registry)


async def export_copy(context: Day1Context) -> NetworkCopy:
    """This network's export: the reads; drift, live status and policies in their API shapes."""
    reads, policies = await asyncio.gather(
        context.network_export.reads(), list_policies(context, EXPORTER)
    )
    statuses = {p.name: p.model_dump(mode="json") for p in policies}
    clusters = tuple(
        ClusterItem(
            site=c.cluster.ref.site,
            mce=c.cluster.ref.mce,
            name=c.cluster.ref.name,
            file=FileDoc(str(c.cluster.ref.path), c.cluster.content, c.cluster.last_change),
            facts=c.facts,
            drift=ClusterDriftOut.of(c.drift).model_dump(mode="json") if c.drift else None,
            addons=c.addons,
            addons_error=c.addons_error,
            status=ClusterLiveStatusOut.of(c.status).model_dump(mode="json") if c.status else None,
            reasons=reasons(c.status) if c.status else (),
        )
        for c in reads.clusters
    )
    return NetworkCopy(
        generation=reads.generation,
        strip_prefix=reads.strip_prefix,
        site_prefix=reads.site_prefix,
        clusters=clusters,
        flavors=reads.flavors,
        policies=tuple(
            PolicyItem(name, file, statuses.get(name)) for name, file in reads.policies.items()
        ),
        files=reads.files,
        sites=reads.sites,
    )


def _authorized(request: Request, token: str) -> bool:
    """No token configured, or the request's bearer is it."""
    if not token:
        return True
    scheme, _, given = request.headers.get("authorization", "").partition(" ")
    return scheme.lower() == "bearer" and hmac.compare_digest(given.strip(), token)


@router.get("/export/metrics", include_in_schema=False)
async def export_metrics(request: Request, context: Context) -> Response:
    """This network's export (ADR-0081), for the bridge to scrape."""
    if not _authorized(request, context.network_export_token):
        raise Unauthorized("the export needs NETWORK_EXPORT_TOKEN as its bearer token")
    body = await asyncio.to_thread(render, await export_copy(context))
    return Response(content=body, media_type=CONTENT_TYPE_LATEST)
