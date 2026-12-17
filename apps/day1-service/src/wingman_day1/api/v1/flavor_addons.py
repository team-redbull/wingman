"""``/api/day1/clusters/{name}/flavor-addons``: the add-ons a cluster's flavor lists (ADR-0075).

A flavor's add-ons stay on its clusters (point 9): day2 reads this before
it removes an add-on from a hosted cluster, and the web before it offers
the removal. A read: any signed-in user, a viewer's cluster by its name
alone and never a KV cluster (``visible.cluster_ref``). Kept apart from
``clusters.py`` so that module stays small (ADR-0056).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from wingman_core.web.auth import CurrentUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.flavor_addons_schemas import FlavorAddonsOut
from wingman_day1.api.v1.visible import cluster_ref, shown
from wingman_day1.application.flavor_addons import flavor_addons

router = APIRouter(prefix="/api/day1/clusters", tags=["clusters"])

Site = Annotated[str | None, Query(max_length=63, description="Site folder")]
Mce = Annotated[str | None, Query(max_length=63, description="MCE folder")]


@router.get("/{name}/flavor-addons")
async def cluster_flavor_addons(
    name: str, context: Context, user: CurrentUser, site: Site = None, mce: Mce = None
) -> FlavorAddonsOut:
    """The flavor the cluster's header names, at that version, and the add-ons it lists.

    ``flavor`` ``null``: the cluster follows none. ``addons`` ``null``: the
    flavor's version cannot be read, and ``error`` says why.
    """
    ref = await cluster_ref(context, user, name, site, mce)
    found = await flavor_addons(context.clusters, context.specs, ref)
    return await shown(context, user, FlavorAddonsOut.of(found))
