"""An MCE's node types and zones, from its hub or the day1 repo (ADR-0072, 2026-12-02 amendment).

With live status (``CLUSTER_STATUS_ENABLED``) the MCE's hub is read, as since
3.69.0: its InfraEnvs are the truth, every zone ``confirmed``, nothing
inferred is added. Without it, or when the hub cannot be read, the answer
comes from the day1 repo (``domain/site_zones.py``): the node types of the
InfraEnvs the MCE's cluster files name (``named_infra_envs``, Inventory's own
fallback), each of the convention spread over the site's zones (an unzoned
InfraEnv, ``c300-mtl``, gives its node type, spread, and is one more of its
InfraEnvs, with no zone), none confirmed; and the answer says which kept the
hub unread. Many deployments
run without live status (the lab among them), and the create form's logical
nodepool (a node type, a NodePool per zone) must work there too.

With ``DAY1_ZONE_LABEL_SPLIT`` (ADR-0073) and the hub read, an InfraEnv off the
convention is split by the zone labels its Agents carry (``agent_zones``),
each zone with its Agent counts. Never from the repo: no repo knows which Agent
carries which zone, so without the hub such an InfraEnv is one NodePool, and
the answer says the split is on (``zone_label_split``) for the form to say why.

The fleet's node types, the flavor editor's suggestions, are every Customer
MCE's, each read the same way (never split: its names are what it suggests).
server-scan's servers say the rest (:meth:`NodeTypeService.servers`, ADR-0072's
2026-12-03 amendment): which node types each site has servers of, and how
many herzi could install, per zone once server-scan records zones.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_core.domain.cluster_kinds import HostedClusterKind, MceKind, mce_kind
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.named_infra_envs import named_by_files
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.status import StatusService
from wingman_day1.application.tree import Day1Tree
from wingman_day1.domain.errors import HubError, ResourceNotFoundError, ServerScanUnavailableError
from wingman_day1.domain.node_types import NodeType
from wingman_day1.domain.server_supply import NodeTypeServers, supply
from wingman_day1.domain.site_zones import SiteZone, in_zone_order, repo_node_types, site_zones
from wingman_day1.integrations.server_scan.ports import ServerInventory

STATUS_OFF: Final = (
    "Live status is off (CLUSTER_STATUS_ENABLED=false): the MCE's InfraEnvs are not read, so "
    "its node types and zones come from the day1 repo."
)


class Source(StrEnum):
    """Where an answer comes from."""

    HUB = "hub"
    """The MCE's InfraEnvs, read live: every zone confirmed."""
    DAY1 = "day1"
    """The day1 repo: the cluster files' InfraEnvs and the site's zones, none confirmed."""


class Unread(StrEnum):
    """Why the MCE's hub was not read."""

    STATUS_OFF = "status-off"
    HUB_UNREADABLE = "hub-unreadable"


@dataclass(frozen=True, slots=True)
class MceZone:
    """A zone of an MCE's site, whether its hub was seen to serve it, and what shows it."""

    zone: str
    confirmed: bool
    seen_in: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class MceNodeTypes:
    """An MCE's node types and zones, and where they come from."""

    mce: str
    site: str | None
    """``None`` only for an MCE its hub serves that the day1 repo has no folder of."""
    source: Source
    unread: Unread | None
    detail: str | None
    """Why the hub was not read, in words; ``None`` from the hub."""
    zones: tuple[MceZone, ...]
    node_types: tuple[NodeType, ...]
    zone_label_split: bool = False
    """``DAY1_ZONE_LABEL_SPLIT``: an InfraEnv off the convention is split, from the hub only."""


@dataclass(frozen=True, slots=True)
class FleetNodeType:
    """A node type some Customer MCE has, and which ones."""

    name: str
    mces: tuple[str, ...]
    confirmed: bool
    """Seen on at least one MCE's hub; ``False`` when only the day1 repo names it."""


SERVER_SCAN_OFF: Final = "server-scan is not configured (SERVER_SCAN_URL is empty)."


@dataclass(frozen=True, slots=True)
class ServerSupply:
    """server-scan's servers by node type and site, or why they are unknown."""

    site: str | None
    """The site asked for; ``None``: every site."""
    read: bool
    detail: str | None
    """Why server-scan was not read, in words; ``None`` when it was."""
    node_types: tuple[NodeTypeServers, ...] = ()


HubRead = tuple[NodeType, ...] | Unread | str
"""The hub's node types; else why not: off, or the read's failure in words."""


@dataclass(frozen=True, slots=True)
class _Repo:
    """What the day1 repo shows: its tree, and each MCE's InfraEnvs as its files name them."""

    tree: Day1Tree
    named: dict[str, list[str]]
    site_prefix: str

    def zones(self, site: str, defaults: Sequence[str]) -> tuple[SiteZone, ...]:
        hubs = [m for s, m in self.tree.mces if s == site]
        kv = [
            ref.name
            for ref in self.tree.clusters
            if ref.site == site and ref.kind is HostedClusterKind.KV
        ]
        infra_envs = [name for mce in hubs for name in self.named.get(mce, [])]
        return site_zones(
            site,
            hubs=hubs,
            kv_clusters=kv,
            infra_envs=infra_envs,
            defaults=defaults,
            prefix=self.site_prefix,
        )


class NodeTypeService:
    """The create form's node types and zones, and the flavor editor's suggestions."""

    def __init__(
        self,
        sites: SiteCatalog,
        clusters: ClusterService,
        status: StatusService | None,
        *,
        default_zones: Sequence[str],
        zone_label_split: bool = False,
        inventory: ServerInventory | None = None,
    ) -> None:
        """``status`` reads the hubs (``None``: live status off); ``default_zones`` every site's.

        ``zone_label_split`` splits an InfraEnv off the convention by its Agents' zones;
        ``inventory`` is server-scan (``None``: not configured).
        """
        self._sites = sites
        self._clusters = clusters
        self._status = status
        self._defaults = tuple(default_zones)
        self._split = zone_label_split
        self._inventory = inventory

    async def servers(self, site: str | None = None) -> ServerSupply:
        """server-scan's servers by node type and site (``site`` keeps one); never a failure."""
        if self._inventory is None:
            return ServerSupply(site, False, SERVER_SCAN_OFF)
        try:
            rows = await self._inventory.rows()
        except ServerScanUnavailableError as exc:
            return ServerSupply(site, False, f"server-scan could not be read: {exc}")
        return ServerSupply(site, True, None, supply(rows, site=site))

    async def for_mce(self, mce: str) -> MceNodeTypes:
        """``mce``'s node types and its zones; an MCE the repo and its hub lack is a 404."""
        tree = await self._sites.tree()
        site = next((s for s, m in tree.mces if m == mce), None)
        found = await self._hub(mce, split=self._split)
        if isinstance(found, tuple):
            return _from_hub(mce, site, found, split=self._split)
        if site is None:
            raise ResourceNotFoundError(f"MCE {mce!r} does not exist in the day1 repo")
        repo = await self._repo(tree)
        zones = repo.zones(site, self._defaults)
        unread = found if isinstance(found, Unread) else Unread.HUB_UNREADABLE
        return MceNodeTypes(
            mce,
            site,
            Source.DAY1,
            unread,
            STATUS_OFF if isinstance(found, Unread) else _unreadable(found),
            tuple(MceZone(z.zone, False, z.seen_in) for z in zones),
            self._repo_types(repo, mce, site),
            self._split,
        )

    async def fleet(self) -> tuple[FleetNodeType, ...]:
        """Every Customer MCE's node types, each read as :meth:`for_mce` reads it."""
        tree = await self._sites.tree()
        pairs = [(s, m) for s, m in tree.mces if mce_kind(m) is MceKind.MCE]
        read = await asyncio.gather(*(self._hub(m) for _, m in pairs))
        repo = await self._repo(tree) if any(not isinstance(r, tuple) for r in read) else None
        seen: dict[str, tuple[tuple[str, ...], bool]] = {}
        for (site, mce), found in zip(pairs, read, strict=True):
            hub = isinstance(found, tuple)
            types = found if isinstance(found, tuple) else self._repo_types(repo, mce, site)
            for node_type in types:
                mces, confirmed = seen.get(node_type.name, ((), False))
                seen[node_type.name] = ((*mces, mce), confirmed or hub)
        return tuple(FleetNodeType(n, mces, c) for n, (mces, c) in sorted(seen.items()))

    async def _hub(self, mce: str, *, split: bool = False) -> HubRead:
        if self._status is None:
            return Unread.STATUS_OFF
        try:
            return await self._status.node_types(mce, zone_label_split=split)
        except HubError as exc:
            return f"{type(exc).__name__.removesuffix('Error')}: {exc}"

    async def _repo(self, tree: Day1Tree) -> _Repo:
        named = named_by_files(await self._clusters.clusters())
        return _Repo(tree, named, self._sites.site_prefix)

    def _repo_types(self, repo: _Repo | None, mce: str, site: str) -> tuple[NodeType, ...]:
        """``mce``'s node types as the repo shows them, spread over its site's zones."""
        if repo is None:
            return ()
        zones = tuple(z.zone for z in repo.zones(site, self._defaults))
        return repo_node_types(repo.named.get(mce, []), zones)


def _unreadable(failure: str) -> str:
    return f"The MCE could not be read ({failure}): its node types and zones are the day1 repo's."


def _from_hub(
    mce: str, site: str | None, types: tuple[NodeType, ...], *, split: bool
) -> MceNodeTypes:
    """The hub's answer: its node types, and the zones its InfraEnvs or Agents serve, confirmed."""
    seen: dict[str, list[str]] = {}
    for node_type in types:
        what = "Agents of InfraEnv" if node_type.zone_label else "InfraEnv"
        for zone in node_type.zones:
            if zone.zone is not None:
                seen.setdefault(zone.zone, []).append(f"{what} {zone.infra_env}")
    zones = tuple(MceZone(z, True, tuple(seen[z])) for z in in_zone_order(seen))
    return MceNodeTypes(mce, site, Source.HUB, None, None, zones, types, split)
