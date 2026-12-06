"""A KV cluster's VMs, part of the composition root (ADR-0074).

The read goes through the one cached ``ServerInventory`` the Nodes tab,
placement and Inventory Management share (``context.py`` builds it), so a page
that polls reads each collector's VMs at most once per replica per
``DAY1_CACHE_TTL_SECONDS``. Kept apart so ``context.py`` stays one screen of wiring
per system.
"""

from __future__ import annotations

from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.kv_vms import KvVmService
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.integrations.server_scan.compose import server_scan_ui
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports import RepoReads
from wingman_day1.settings import Day1Settings


def kv_vm_service(
    settings: Day1Settings,
    clusters: ClusterService,
    day1: RepoReads,
    inventory: ServerInventory | None,
    *,
    naming: HostedClusterNaming,
) -> KvVmService | None:
    """The KV clusters' VMs from server-scan; ``None`` without it (the route answers 501)."""
    if inventory is None:
        return None
    return KvVmService(clusters, day1, inventory, naming=naming, ui_url=server_scan_ui(settings))
