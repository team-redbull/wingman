"""Upgrades' part of the composition root (ADR-0055).

The upgrade-cluster workflow's adapter (real, none, or the fake fleet's) and
the use case, both only while ``DAY1_UPGRADES`` is on: off, the use case is
:class:`Off` and the upgrade routes answer 501. The fleet's runs are read through a
short cache, a cluster's own run uncached: the page polls it while it runs.
"""

from __future__ import annotations

from typing import Final

from wingman_core.infrastructure.cache import TtlCache
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock
from wingman_day1.api.deps import Off
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.upgrades import UpgradeService
from wingman_day1.composition.closers import Close
from wingman_day1.infrastructure.workflows.cached import CachedUpgradeWorkflow
from wingman_day1.infrastructure.workflows.upgrade import HttpUpgradeWorkflow
from wingman_day1.ports.workflows import UpgradeWorkflow
from wingman_day1.settings import Day1Settings

FLEET_RUNS_TTL_SECONDS: Final = 10.0
"""The longest the fleet's upgrade runs are kept: the clusters list reads them every 15 s."""
UPGRADES_OFF: Final = (
    "Upgrades are not turned on in this deployment (DAY1_UPGRADES=false): a cluster's "
    "version changes by editing its file."
)


def upgrade_workflow(
    settings: Day1Settings, *, metrics: WingmanMetrics, clock: Clock, closers: list[Close]
) -> UpgradeWorkflow | None:
    """The upgrade-cluster workflow when upgrades are on; or, with the fake fleet, its fake."""
    if not settings.day1_upgrades:
        return None
    if settings.day1_fake_fleet:
        from wingman_day1.infrastructure.fakes.upgrade import demo_upgrades
        from wingman_day1.infrastructure.fakes.upgrade_script import (
            default_upgrade_file,
            load_upgrade_script,
        )

        return demo_upgrades(load_upgrade_script(default_upgrade_file()), clock=clock)
    workflow = HttpUpgradeWorkflow(
        base_url=settings.workflows_api_url,
        verify=settings.workflows_tls_verify,
        timeout_seconds=settings.workflows_timeout_seconds,
        targets_timeout_seconds=settings.workflows_targets_timeout_seconds,
        metrics=metrics,
    )
    closers.append(workflow.aclose)
    return workflow


def upgrade_service(
    settings: Day1Settings,
    workflow: UpgradeWorkflow | None,
    clusters: ClusterService,
    cache: TtlCache,
) -> UpgradeService | Off:
    """The upgrade use case while ``DAY1_UPGRADES`` is on."""
    if not settings.day1_upgrades or workflow is None:
        return Off(UPGRADES_OFF)
    ttl = min(settings.day1_cache_ttl_seconds, FLEET_RUNS_TTL_SECONDS)
    return UpgradeService(
        workflow, clusters, cached=CachedUpgradeWorkflow(workflow, cache, ttl=ttl)
    )
