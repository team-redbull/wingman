"""Sites and MCEs (read-only, ADR-0018), the releases an MCE offers, its InfraEnvs and node types.

An MCE's node types and zones answer with or without its hub (ADR-0072's
2026-12-02 amendment): from the hub with live status, else from the day1
repo, and say which. ``/infraenvs`` stays the hub's alone (501 without it).

``POST /api/day1/sites`` is gone: Wingman creates no site (it answers 405). An
MCE is created by the platform's workflow (``mce_workflows.py``, ADR-0082).
Every read here is
an admin's (``AdminUser``, ADR-0067): a viewer never receives a list of sites,
MCEs or seeds, so a viewer's ``403`` comes before anything is read. Each MCE
says its kind: a Customer MCE or a seed.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, Query

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context, NodeTypes, Status
from wingman_day1.api.v1.node_types_schemas import (
    FleetNodeTypeOut,
    MceZonesOut,
    NodeTypeOut,
    ServerSupplyOut,
)
from wingman_day1.api.v1.sites_schemas import MceOut, OpenShiftVersionsOut

sites_router = APIRouter(prefix="/api/day1/sites", tags=["sites"])
mces_router = APIRouter(prefix="/api/day1/mces", tags=["mces"])
node_types_router = APIRouter(prefix="/api/day1/node-types", tags=["mces"])

Name = Annotated[str, Path(min_length=1, max_length=63)]


@sites_router.get("")
async def list_sites(context: Context, user: AdminUser) -> list[str]:
    """Site folders of the day1 repo."""
    return await context.sites.sites()


@sites_router.get("/{site}/mces")
async def list_site_mces(site: Name, context: Context, user: AdminUser) -> list[str]:
    """MCE folder names under a site."""
    return await context.sites.mce_names(site)


@mces_router.get("")
async def list_mces(
    context: Context,
    user: AdminUser,
    site: Annotated[str | None, Query(max_length=63)] = None,
) -> list[MceOut]:
    """Every MCE and seed (or one site's): its kind, default mastertag, hub version and naming."""
    return [MceOut.of(view) for view in await context.sites.mces(site)]


@mces_router.get("/{mce}/openshift-versions")
async def list_openshift_versions(
    mce: Name, context: Context, user: AdminUser
) -> OpenShiftVersionsOut:
    """Releases a new cluster on the MCE may use, from the day1 repo's ``upgrade/`` folder.

    A missing or broken ``upgrade/`` file is listed in ``problems`` with no versions,
    never answered with every release (ADR-0034).
    """
    return OpenShiftVersionsOut.of(await context.sites.openshift_versions(mce))


@mces_router.get("/{mce}/infraenvs")
async def list_infraenvs(mce: Name, user: AdminUser, status: Status) -> list[str]:
    """InfraEnv names on the MCE hub (501 when live status is off)."""
    return await status.infra_envs(mce)


@mces_router.get("/{mce}/node-types")
async def list_node_types(mce: Name, user: AdminUser, node_types: NodeTypes) -> list[NodeTypeOut]:
    """The MCE's node types, each with its zones' InfraEnvs (ADR-0072).

    ``r760-mtl-az1`` and ``r760-mtl-az2`` are node type ``r760-mtl`` in zones
    ``az1`` and ``az2``; a name off the naming convention is its own node type.
    From the hub with live status (every zone ``confirmed``); else the node
    types the MCE's cluster files name, spread over the site's zones
    (``source: day1``, none confirmed). ``/zones`` says why and which zones.
    """
    return NodeTypeOut.every(await node_types.for_mce(mce))


@mces_router.get("/{mce}/zones")
async def list_zones(mce: Name, user: AdminUser, node_types: NodeTypes) -> MceZonesOut:
    """The zones a node type is spread over on the MCE, where they come from, and why.

    From the hub, the zones its InfraEnvs serve; else the site's: the
    deployment's default zones and any other its day1 repo shows.
    """
    return MceZonesOut.of(await node_types.for_mce(mce))


@node_types_router.get("")
async def list_fleet_node_types(user: AdminUser, node_types: NodeTypes) -> list[FleetNodeTypeOut]:
    """Every Customer MCE's node types, by name: the flavor editor's suggestions."""
    return [FleetNodeTypeOut.of(t) for t in await node_types.fleet()]


@node_types_router.get("/servers")
async def list_node_type_servers(
    user: AdminUser,
    node_types: NodeTypes,
    site: Annotated[str | None, Query(min_length=1, max_length=63)] = None,
) -> ServerSupplyOut:
    """server-scan's servers by node type and site (``site`` keeps one), per zone once it says.

    A server named ``ocp-<flavor>-<size>-<site>-<serial>`` serves node type
    ``<flavor>-<size>`` at ``<site>``; a name off the convention serves none.
    Without server-scan, or when it fails, ``read`` is ``false`` and
    ``detail`` says why: the counts are unknown, never zero.
    """
    return ServerSupplyOut.of(await node_types.servers(site))
