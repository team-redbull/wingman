"""The use cases wired onto the adapters: the :class:`Day1Context` the routes read."""

from __future__ import annotations

from typing import Final

from wingman_core.domain.mr_conventions import Repo
from wingman_core.infrastructure.cache import TtlCache
from wingman_core.infrastructure.session_tokens import SessionTokens
from wingman_core.infrastructure.snapshots import RepoSnapshots
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock, system_clock
from wingman_core.settings import AuthSettings, project_ref
from wingman_day1.api.deps import Day1Context
from wingman_day1.application.agent_labels import AgentLabelsService
from wingman_day1.application.approvals import ApprovalService, RepoKey
from wingman_day1.application.audit import AuditService
from wingman_day1.application.auth import AuthService
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.drift import DriftService
from wingman_day1.application.imports import ImportService
from wingman_day1.application.kv_clusters import KvClusterService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.network import NetworkService
from wingman_day1.application.placement import PlacementService
from wingman_day1.application.rollouts import RolloutService
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.application.sync import SyncService
from wingman_day1.composition import platform_adapters as platform
from wingman_day1.composition.adapters import Adapters
from wingman_day1.composition.hubs import node_service, node_type_service, status_service
from wingman_day1.composition.inventory import inventory_service
from wingman_day1.composition.kv import kv_vm_service
from wingman_day1.composition.platform_links import platforms
from wingman_day1.composition.quick_links import quick_links_service
from wingman_day1.composition.scale import scale_service
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.infrastructure.day2.cached import CachedDay2Addons
from wingman_day1.infrastructure.hub.cached import CachedHubApi
from wingman_day1.infrastructure.merge_requests import (
    GitClusterProvisioner,
    GitRolloutMergeRequests,
    GitSpecChanges,
    MergeRequestWriter,
)
from wingman_day1.infrastructure.repositories import CachedRepository
from wingman_day1.infrastructure.rollout_events import MetricRolloutEvents
from wingman_day1.integrations.segments_manager import compose as segments_manager
from wingman_day1.integrations.server_scan import compose as server_scan
from wingman_day1.ports import HubApi
from wingman_day1.settings import Day1Settings

HUB_TTL_SECONDS: Final = 10.0
"""The longest live status and the nodes view cache an MCE read (ADR-0041)."""
PLACEMENT_TTL_SECONDS: Final = 5.0
"""The longest placement keeps an MCE's nodes and pods: read when a create asks (ADR-0050)."""


def _cached_hub(hub: HubApi | None, cache: TtlCache, ttl: float) -> CachedHubApi | None:
    """``hub``'s reads kept in ``cache`` for ``ttl`` seconds; ``None`` without live status."""
    return CachedHubApi(hub, cache, ttl=ttl) if hub is not None else None


def build_context(
    *,
    settings: Day1Settings,
    auth: AuthSettings,
    adapters: Adapters,
    session_tokens: SessionTokens,
    cache: TtlCache,
    clock: Clock = system_clock,
    metrics: WingmanMetrics | None = None,
) -> Day1Context:
    """Wire the use cases onto the adapters."""
    ttl = settings.day1_cache_ttl_seconds
    gitlab = adapters.gitlab
    snapshots = RepoSnapshots(gitlab, cache, ttl=ttl)
    day1 = CachedRepository(
        gitlab,
        cache,
        key=RepoKey.DAY1,
        project=project_ref(settings.day1_gitlab_project_id),
        ttl=ttl,
        snapshots=snapshots,
    )
    specs_repo = CachedRepository(
        gitlab,
        cache,
        key=RepoKey.SPECS,
        project=project_ref(settings.specs_gitlab_project_id),
        ttl=ttl,
        snapshots=snapshots,
    )
    naming = HostedClusterNaming(settings.day1_cluster_name_strip_prefix)
    owned = settings.workflow_keys()
    site_catalog = SiteCatalog(day1)
    machine_configs = MachineConfigService(day1, specs_repo)
    spec_catalog = SpecCatalog(
        specs_repo,
        GitSpecChanges(
            MergeRequestWriter(gitlab, specs_repo, repo=Repo.SPECS, label="specs", clock=clock),
            specs_root=settings.specs_root_path,
        ),
        machine_configs,
        specs_root=settings.specs_root_path,
        infra_envs=owned.infra_envs,
    )
    day1_writer = MergeRequestWriter(gitlab, day1, repo=Repo.DAY1, label="day1", clock=clock)
    provisioner = GitClusterProvisioner(day1_writer)
    rollout_writer = GitRolloutMergeRequests(gitlab, day1, day1_writer)
    inventory = server_scan.cached_inventory(adapters.inventory, cache, ttl=ttl)
    # Placement always runs (ADR-0050): MCE reads kept for seconds, else Git and server-scan
    placement = PlacementService(
        day1,
        site_catalog,
        _cached_hub(adapters.hub, cache, PLACEMENT_TTL_SECONDS),
        inventory=inventory,
        min_free_pods=settings.placement_min_free_pods,
        specs=spec_catalog,
        infraenv_namespace=settings.mce_infraenv_namespace or None,
        record=metrics.observe_placement if metrics is not None else None,
        used_agent_labels=owned.used_agent_labels,
    )
    cluster_service = ClusterService(
        day1,
        site_catalog,
        spec_catalog,
        provisioner,
        machine_configs,
        naming=naming,
        provision=adapters.provision,
        placement=placement,
        owned=owned,
    )
    drift = DriftService(
        cluster_service,
        spec_catalog,
        CachedDay2Addons(adapters.day2, cache, ttl=ttl),
        machine_configs,
        day1,
    )
    repos = {RepoKey.DAY1: day1, RepoKey.SPECS: specs_repo}
    # One cache of hub reads for live status and the nodes view, shared by every user (ADR-0041)
    hub = _cached_hub(adapters.hub, cache, min(ttl, HUB_TTL_SECONDS))
    # InfraEnvs rarely change: their list is kept longer than live status's reads (ADR-0040)
    infra_env_hub = _cached_hub(adapters.hub, cache, settings.mce_infraenv_cache_seconds)
    nodes = node_service(
        settings,
        hub,
        cluster_service,
        inventory=inventory,
        uninstall=adapters.uninstall,
        cache=cache,
        ttl=ttl,
    )
    status = status_service(settings, hub, cluster_service, naming=naming, infra_envs=infra_env_hub)
    network = NetworkService(
        cluster_service, segments_manager.network_ledger(adapters.ledger, cache, ttl=ttl)
    )
    sync = SyncService(
        cluster_service,
        spec_catalog,
        drift,
        machine_configs,
        provisioner,
        day1,
        rollout_writer,
        owned=owned,
        day2=adapters.day2_installs,
    )
    rollouts = RolloutService(
        cluster_service,
        spec_catalog,
        sync,
        drift,
        machine_configs,
        day1,
        rollout_writer,
        day2=adapters.day2_installs,
        events=MetricRolloutEvents(metrics),
        clock=clock,
    )
    imports = ImportService(
        cluster_service, spec_catalog, drift, machine_configs, provisioner, adapters.day2_installs
    )
    dev_secret = settings.dev_auth_secret.get_secret_value() if settings.dev_auth_enabled else None
    return Day1Context(
        clusters=cluster_service,
        sites=site_catalog,
        specs=spec_catalog,
        approvals=ApprovalService(gitlab, repos, owned=owned),
        audit=AuditService(repos),
        drift=drift,
        imports=imports,
        sync=sync,
        rollouts=rollouts,
        auth=AuthService(
            session_tokens,
            identity=adapters.identity,
            admin_groups=auth.admin_groups,
            viewer_groups=auth.viewer_groups,
            dev_secret=dev_secret,
        ),
        repos=repos,
        machine_configs=machine_configs,
        network=network,
        delete_workflow=adapters.delete_workflow,
        nodes=nodes,
        status=status,
        webhook_secret=settings.gitlab_webhook_secret.get_secret_value() or None,
        status_poll_seconds=settings.day1_status_poll_seconds,
        segments_manager_ui_url=segments_manager.segments_manager_ui(settings) or None,
        placement=placement,
        quick_links=quick_links_service(settings, site_catalog),
        upgrades=platform.upgrade_service(settings, adapters.upgrade, cluster_service, cache),
        scale=scale_service(settings, adapters.scale, cluster_service),
        agent_labels=AgentLabelsService(cluster_service, day1, owned.excluded_agent_labels),
        inventory=inventory_service(
            settings,
            site_catalog,
            cluster_service,
            inventory=inventory,
            hub=adapters.hub,
            workflows=adapters.add_server,
            cache=cache,
        ),
        platforms=platforms(settings, ledger=adapters.ledger, inventory=adapters.inventory),
        kv_clusters=KvClusterService(
            day1,
            cluster_service,
            site_catalog,
            spec_catalog,
            machine_configs,
            provision=adapters.provision,
            naming=naming,
            owned=owned,
            hub_infra_envs=status.infra_envs if status is not None else None,
        ),
        node_types=node_type_service(settings, site_catalog, cluster_service, status, inventory),
        kv_vms=kv_vm_service(settings, cluster_service, day1, inventory, naming=naming),
    )
