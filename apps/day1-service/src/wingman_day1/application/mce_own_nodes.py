"""List the nodes of an MCE's or a seed's own cluster, for its page (ADR-0082).

From the MCE's API with live status (``CLUSTER_STATUS_ENABLED``). Without it,
or when the MCE cannot be read, from server-scan, which has only the physical
workers; the answer says which it is and why, so a short list is never taken
for the whole cluster. With neither, there is no source and no node, and the
answer says why: unknown, never "none".
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_day1.application.placement_hub import read_hub
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.domain.errors import ResourceNotFoundError, ServerScanUnavailableError
from wingman_day1.domain.mce_own_nodes import OwnNode, nodes_of_hub, nodes_of_server_scan
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.hub import HubApi

STATUS_OFF: Final = "Live status is off (CLUSTER_STATUS_ENABLED=false)."
NO_SERVER_SCAN: Final = "server-scan is not configured (SERVER_SCAN_URL)."


class NodesSource(StrEnum):
    """Where the nodes come from."""

    HUB = "hub"
    """The MCE's API: every node."""
    SERVER_SCAN = "server-scan"
    """server-scan: the physical workers only, and not how they are."""


@dataclass(frozen=True, slots=True)
class OwnNodes:
    """An MCE's own nodes, where they come from, and why it is not the MCE or not all of it."""

    mce: str
    source: NodesSource | None
    """``None``: neither could be read, so the nodes are unknown."""
    detail: str | None
    nodes: tuple[OwnNode, ...] = ()


class MceNodeService:
    """An MCE's own nodes, from its API or server-scan."""

    def __init__(
        self, sites: SiteCatalog, hub: HubApi | None, inventory: ServerInventory | None
    ) -> None:
        """``hub`` is ``None`` with live status off, ``inventory`` without server-scan."""
        self._sites = sites
        self._hub = hub
        self._inventory = inventory

    async def nodes(self, mce: str) -> OwnNodes:
        """``mce``'s own nodes; a name that is no MCE or seed of the day1 repo is a 404."""
        tree = await self._sites.tree()
        if not any(name == mce for _, name in tree.mces):
            raise ResourceNotFoundError(f"MCE {mce!r} does not exist in the day1 repo")
        why = STATUS_OFF
        if self._hub is not None:
            (nodes, unread), (pods, pods_unread) = await asyncio.gather(
                read_hub(mce, "nodes", self._hub.nodes(mce)),
                read_hub(mce, "pods", self._hub.pods_per_node(mce)),
            )
            if nodes is not None:
                return OwnNodes(mce, NodesSource.HUB, pods_unread, nodes_of_hub(nodes, pods))
            why = unread or ""
        return await self._from_server_scan(mce, why)

    async def _from_server_scan(self, mce: str, why: str) -> OwnNodes:
        """server-scan's physical workers of ``mce``; ``why`` is what kept the MCE unread."""
        if self._inventory is None:
            return OwnNodes(mce, None, f"{why} {NO_SERVER_SCAN}")
        try:
            rows = await self._inventory.rows()
        except ServerScanUnavailableError as exc:
            return OwnNodes(mce, None, f"{why} server-scan could not be read: {exc}.")
        return OwnNodes(mce, NodesSource.SERVER_SCAN, why, nodes_of_server_scan(rows, mce))
