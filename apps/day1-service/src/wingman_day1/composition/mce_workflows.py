"""The composition root's part for creating MCEs and adding their nodes (ADR-0082).

The two workflows' adapter (real, none, or the fake fleet's) wherever the
orchestrator is, and the use case over it: server-scan through the shared
cached ``ServerInventory``, the runs through their own short cache.
"""

from __future__ import annotations

from wingman_core.infrastructure.cache import TtlCache
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock
from wingman_day1.application.mce_workflows import MceWorkflowService
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.composition.closers import Close
from wingman_day1.composition.inventory import RUNS_TTL_SECONDS
from wingman_day1.infrastructure.workflows.cached import CachedMceWorkflows
from wingman_day1.infrastructure.workflows.mce import HttpMceWorkflows
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.hub import HubApi
from wingman_day1.ports.workflows import MceWorkflows
from wingman_day1.settings import Day1Settings


def mce_workflow_service(
    settings: Day1Settings,
    sites: SiteCatalog,
    *,
    inventory: ServerInventory | None,
    workflows: MceWorkflows | None,
    cache: TtlCache,
) -> MceWorkflowService:
    """The use case, always there: each half says why it is off."""
    ttl = min(settings.day1_cache_ttl_seconds, RUNS_TTL_SECONDS)
    return MceWorkflowService(
        sites,
        inventory,
        CachedMceWorkflows(workflows, cache, ttl=ttl) if workflows is not None else None,
        create_mces=settings.day1_create_mces,
        add_nodes=settings.day1_add_mce_nodes,
    )


def mce_workflows(
    settings: Day1Settings,
    *,
    inventory: ServerInventory | None,
    fake_hub: HubApi | None = None,
    metrics: WingmanMetrics,
    clock: Clock,
    closers: list[Close],
) -> MceWorkflows | None:
    """Both workflows wherever the orchestrator is; the fake fleet's act on its own fakes."""
    if settings.day1_fake_fleet:
        from wingman_day1.infrastructure.fakes.hub import FakeHubApi
        from wingman_day1.infrastructure.fakes.mce_workflows import FakeMceWorkflows
        from wingman_day1.integrations.server_scan.infrastructure.fake import (
            FakeServerInventory,
        )

        if not isinstance(inventory, FakeServerInventory):
            raise TypeError("the fake fleet's MCE workflows need its fake server-scan")
        joined = fake_hub.join if isinstance(fake_hub, FakeHubApi) else None
        return FakeMceWorkflows(inventory, clock=clock, joined=joined)
    if not settings.workflows_api_url:
        return None
    workflows = HttpMceWorkflows(
        base_url=settings.workflows_api_url,
        verify=settings.workflows_tls_verify,
        timeout_seconds=settings.workflows_timeout_seconds,
        metrics=metrics,
    )
    closers.append(workflows.aclose)
    return workflows
