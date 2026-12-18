"""The Configs page's use cases, part of the composition root (ADR-0077).

What uses each config is read through the use cases and the cached repos
every other page shares (the clusters, the flavors, the defaults, the
policies, the open merge requests), so the page reads nothing new; its
deletes are day1 merge requests through the one day1 writer. Kept apart so
``context.py`` stays one screen of wiring per system.
"""

from __future__ import annotations

from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.config_create import ConfigCreation
from wingman_day1.application.config_sources import ConfigSources
from wingman_day1.application.configs import ConfigService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.infrastructure.merge_requests import (
    GitConfigAdditions,
    GitConfigRemovals,
    MergeRequestWriter,
)
from wingman_day1.ports.repos import RepoReads


def config_service(
    *,
    day1: RepoReads,
    specs_repo: RepoReads,
    clusters: ClusterService,
    specs: SpecCatalog,
    machine_configs: MachineConfigService,
    policies: PolicyCatalog,
    naming: HostedClusterNaming,
    specs_root: str,
    writer: MergeRequestWriter,
) -> tuple[ConfigService, ConfigCreation]:
    """Every config and what uses it, a delete or a retirement; New machine config. Day1 MRs."""
    sources = ConfigSources(
        day1=day1,
        specs_repo=specs_repo,
        clusters=clusters,
        specs=specs,
        machine_configs=machine_configs,
        policies=policies,
        naming=naming,
        specs_root=specs_root,
    )
    return (
        ConfigService(sources, machine_configs, policies, day1, GitConfigRemovals(writer)),
        ConfigCreation(machine_configs, day1, sources, GitConfigAdditions(writer)),
    )
