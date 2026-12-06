"""A flavor rollout's sync plans, kept while what they were made from stays the same.

The rollout status, the review page's preview and each run plan every
cluster that follows a flavor; a plan is made once and kept per cluster and
flavor version (ADR-0044's 2026-12-06 amendment). It is reused only while
the cluster file, the flavor and both catalogs (``mc-files/`` and
``tuning/``) are equal to those it was made from, compared by value: a
flavor edited in review at the same version, or a machine config or tuning
profile added to the day1 repo, is planned again, never answered from a plan
made before it.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Final

from wingman_day1.application.clusters import ClusterFile
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.sync import SyncPlan, SyncService
from wingman_day1.domain.errors import InvalidInputError, UneditableFileError
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.specs import ClusterSpec
from wingman_day1.domain.tuning_profiles import TuningCatalog

KEPT_PLANS: Final = 10_000
"""Plans kept; past it they are all dropped and made again as they are read."""


@dataclass(frozen=True, slots=True)
class PlanCatalogs:
    """What a sync plan resolves names against, read once per status, preview or run."""

    machine_configs: MachineConfigCatalog
    tuning: TuningCatalog


@dataclass(frozen=True, slots=True)
class _Kept:
    content: str
    spec: ClusterSpec
    catalogs: PlanCatalogs
    plan: SyncPlan

    def made_from(self, cluster: ClusterFile, spec: ClusterSpec, catalogs: PlanCatalogs) -> bool:
        return self.content == cluster.content and self.spec == spec and self.catalogs == catalogs


class RolloutPlans:
    """Each cluster's sync plan to a flavor version, made by ``sync`` and kept per replica."""

    def __init__(
        self, sync: SyncService, machine_configs: MachineConfigService, *, limit: int = KEPT_PLANS
    ) -> None:
        """Plan with ``sync`` against ``machine_configs``' catalogs; keep at most ``limit``."""
        self._sync = sync
        self._machine_configs = machine_configs
        self._limit = limit
        self._kept: dict[tuple[ClusterRef, str, str], _Kept] = {}

    async def catalogs(self) -> PlanCatalogs:
        """Both catalogs as the day1 repo has them now."""
        machine_configs, tuning = await asyncio.gather(
            self._machine_configs.catalog(), self._machine_configs.tuning()
        )
        return PlanCatalogs(machine_configs, tuning)

    async def plan(
        self, cluster: ClusterFile, spec: ClusterSpec, catalogs: PlanCatalogs
    ) -> tuple[SyncPlan | None, tuple[str, ...]]:
        """``cluster``'s plan to ``spec``, or why there is none (as a person would be told)."""
        key = (cluster.ref, spec.metadata.name, spec.metadata.version)
        kept = self._kept.get(key)
        if kept is not None and kept.made_from(cluster, spec, catalogs):
            return kept.plan, kept.plan.problems
        try:
            plan = await self._sync.plan(
                cluster, spec, catalogs.machine_configs, tuning=catalogs.tuning, addons=False
            )
        except UneditableFileError as exc:
            return None, tuple(f"{exc}: {p}" for p in exc.problems) or (str(exc),)
        except InvalidInputError as exc:
            return None, exc.problems or (str(exc),)
        if len(self._kept) >= self._limit:
            self._kept.clear()
        self._kept[key] = _Kept(cluster.content, spec, catalogs, plan)
        return plan, plan.problems
