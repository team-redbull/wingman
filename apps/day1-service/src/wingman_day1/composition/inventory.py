"""Inventory Management's part of the composition root (ADR-0057).

The add-server-to-mce workflow's adapter (real, none, or the fake fleet's),
and the page's use case: it reads server-scan through the one cached
``ServerInventory`` the Nodes tab and placement share (``context.py`` builds it),
each MCE's InfraEnvs kept as long as the create form keeps them (else from
its day1 cluster files), its used Agents for as long as the page refreshes,
and the add-server runs through their own short cache.
"""

from __future__ import annotations

from typing import Final

from wingman_core.infrastructure.cache import TtlCache
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock
from wingman_day1.api.deps import Off
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.inventory import InventoryService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.composition.closers import Close
from wingman_day1.infrastructure.hub.cached import CachedHubApi
from wingman_day1.infrastructure.workflows.add_server import HttpAddServerWorkflow
from wingman_day1.infrastructure.workflows.cached import CachedAddServerWorkflow
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.hub import HubApi
from wingman_day1.ports.workflows import AddServerWorkflow
from wingman_day1.settings import Day1Settings

RUNS_TTL_SECONDS: Final = 10.0
"""The longest an add-server run's phase is kept: the page re-reads the runs every 10 s."""
USED_AGENTS_TTL_SECONDS: Final = 30.0
"""The longest an MCE's used Agents are kept: the page re-reads its pools every 30 s."""
INVENTORY_OFF: Final = (
    "Inventory Management is not set up in this deployment: it counts server-scan's servers, "
    "and SERVER_SCAN_URL is empty."
)


def inventory_service(
    settings: Day1Settings,
    sites: SiteCatalog,
    clusters: ClusterService,
    *,
    inventory: ServerInventory | None,
    hub: HubApi | None,
    workflows: AddServerWorkflow | None,
    cache: TtlCache,
    policies: PolicyCatalog | None = None,
) -> InventoryService | Off:
    """The page over the shared caches; off without server-scan.

    ``hub`` is the MCE hubs' uncached reads (``None``: live status off).
    """
    if inventory is None:
        return Off(INVENTORY_OFF)
    infra_envs = agents = None
    if hub is not None:
        infra_envs = CachedHubApi(hub, cache, ttl=settings.mce_infraenv_cache_seconds)
        agents = CachedHubApi(hub, cache, ttl=USED_AGENTS_TTL_SECONDS)
    return InventoryService(
        sites,
        inventory,
        clusters=clusters,
        hub=infra_envs,
        workflows=(
            CachedAddServerWorkflow(
                workflows, cache, ttl=min(settings.day1_cache_ttl_seconds, RUNS_TTL_SECONDS)
            )
            if workflows is not None
            else None
        ),
        add_servers=settings.day1_add_servers,
        namespace=settings.mce_infraenv_namespace or None,
        agents=agents,
        excluded_agent_labels=settings.workflow_keys().excluded_agent_labels,
        policies=policies,
    )


def add_server_workflow(
    settings: Day1Settings,
    *,
    inventory: ServerInventory | None,
    metrics: WingmanMetrics,
    clock: Clock,
    closers: list[Close],
) -> AddServerWorkflow | None:
    """add-server-to-mce wherever the orchestrator is (its runs are read even when adding is off).

    With the fake fleet, its fake acts on the fake server-scan ``inventory``
    and adds the demo's servers to it (``dev/fleet-fixtures/inventory.yaml``).
    """
    if settings.day1_fake_fleet:
        from wingman_day1.infrastructure.fakes.inventory_demo import fake_add_server
        from wingman_day1.integrations.server_scan.infrastructure.fake import (
            FakeServerInventory,
        )

        if not isinstance(inventory, FakeServerInventory):
            raise TypeError("the fake fleet's add-server workflow needs its fake server-scan")
        return fake_add_server(inventory, clock=clock)
    if not settings.workflows_api_url:
        return None
    workflow = HttpAddServerWorkflow(
        base_url=settings.workflows_api_url,
        verify=settings.workflows_tls_verify,
        timeout_seconds=settings.workflows_timeout_seconds,
        metrics=metrics,
    )
    closers.append(workflow.aclose)
    return workflow
