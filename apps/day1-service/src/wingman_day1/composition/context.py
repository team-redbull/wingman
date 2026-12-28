"""The use cases wired onto the adapters: the :class:`Day1Context` the routes read.

Every read goes through the one ``TtlCache`` (ADR-0011); a platform system
that several features read (server-scan, an MCE hub) gets one cache in front
of it, so a page that polls asks it at most once per replica per TTL.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Final

from wingman_core.domain.mr_conventions import Repo
from wingman_core.infrastructure.cache import TtlCache
from wingman_core.infrastructure.session_tokens import SessionTokens
from wingman_core.infrastructure.snapshots import RepoSnapshots
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock, system_clock
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.settings import AuthSettings, project_ref
from wingman_day1.api.deps import Day1Context, Off
from wingman_day1.application.agent_labels import AgentLabelsService
from wingman_day1.application.approvals import ApprovalService, RepoKey
from wingman_day1.application.audit import AuditService
from wingman_day1.application.auth import AuthService
from wingman_day1.application.cluster_policies import ClusterPolicyService
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.drift import DriftService
from wingman_day1.application.flavor_locks import FlavorLocks
from wingman_day1.application.freezes import FreezeService
from wingman_day1.application.frozen_workflows import (
    FrozenAddServer,
    FrozenMceWorkflows,
    FrozenProvision,
    FrozenScale,
    FrozenUninstall,
    FrozenUpgrade,
)
from wingman_day1.application.imports.service import ImportService
from wingman_day1.application.kv_clusters import KvClusterService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.mce_own_nodes import MceNodeService
from wingman_day1.application.network import NetworkService
from wingman_day1.application.network_export import NetworkExport
from wingman_day1.application.placement import PlacementService
from wingman_day1.application.policies import PolicyService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.rollouts import RolloutService
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.application.sync import SyncService
from wingman_day1.composition.adapters import Adapters
from wingman_day1.composition.configs import config_service
from wingman_day1.composition.hubs import node_service, node_type_service, status_service
from wingman_day1.composition.inventory import inventory_service
from wingman_day1.composition.kv import kv_vm_service
from wingman_day1.composition.mce_workflows import mce_workflow_service
from wingman_day1.composition.networks import network_imports
from wingman_day1.composition.platform_links import platforms
from wingman_day1.composition.quick_links import quick_links_service
from wingman_day1.composition.scale import scale_service
from wingman_day1.composition.upgrades import upgrade_service
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.infrastructure.day2.cached import CachedDay2Addons
from wingman_day1.infrastructure.hub.cached import CachedHubApi
from wingman_day1.infrastructure.merge_requests import (
    GitClusterProvisioner,
    GitPolicyChanges,
    GitRolloutMergeRequests,
    GitSpecChanges,
    MergeRequestWriter,
)
from wingman_day1.infrastructure.repositories import CachedRepository
from wingman_day1.infrastructure.rollout_events import MetricRolloutEvents
from wingman_day1.integrations.segments_manager import compose as segments_manager
from wingman_day1.integrations.server_scan import compose as server_scan
from wingman_day1.network_settings import NetworkSettings
from wingman_day1.ports.freezes import WriteGate
from wingman_day1.ports.hub import HubApi
from wingman_day1.settings import Day1Settings

HUB_TTL_SECONDS: Final = 10.0
"""The longest live status and the nodes view cache an MCE read (ADR-0041)."""
PLACEMENT_TTL_SECONDS: Final = 5.0
"""The longest placement keeps an MCE's nodes and pods: read when a create asks (ADR-0050)."""
DELETE_WORKFLOW_OFF: Final = (
    "The delete-cluster workflow is not available yet. Until it exists, deleting a cluster "
    "opens an MR that removes its file, and the cluster's network segment is not released."
)
"""ADR-0033: a contract and a panel; its adapter goes in ``Adapters`` once the workflow exists."""
AGENT_LABELS_OFF: Final = (
    "This deployment excludes no Agent labels: DAY1_EXCLUDED_AGENT_LABELS is empty (ADR-0065)."
)


def build_context(
    *,
    settings: Day1Settings,
    auth: AuthSettings,
    adapters: Adapters,
    session_tokens: SessionTokens,
    cache: TtlCache,
    metrics: WingmanMetrics,
    clock: Clock = system_clock,
    network: NetworkSettings | None = None,
) -> Day1Context:
    """Wire the use cases onto the adapters; ``network`` is other networks' (ADR-0081, off)."""
    network = network or NetworkSettings()
    ttl = settings.day1_cache_ttl_seconds
    gitlab = adapters.gitlab
    day1, specs_repo = _repositories(settings, gitlab, cache)
    repos = {RepoKey.DAY1: day1, RepoKey.SPECS: specs_repo}
    naming = HostedClusterNaming(
        settings.day1_cluster_name_strip_prefix, site_prefix=network.network_site_prefix
    )
    owned = settings.workflow_keys()
    sites = SiteCatalog(day1, site_prefix=naming.site_prefix)
    machine_configs = MachineConfigService(day1, specs_repo)
    policies = PolicyCatalog(day1)
    # A change freeze refuses every write in its scope: each MR's commit, each workflow start
    freezes = FreezeService(policies, day1, clock=clock)
    adapters = _frozen(adapters, freezes)
    specs = _spec_catalog(
        settings, gitlab, specs_repo, machine_configs, infra_envs=owned.infra_envs, clock=clock,
        gate=freezes,
    )  # fmt: skip
    day1_writer = MergeRequestWriter(
        gitlab, day1, repo=Repo.DAY1, label="day1", clock=clock, gate=freezes
    )
    provisioner = GitClusterProvisioner(day1_writer)
    rollout_writer = GitRolloutMergeRequests(gitlab, day1, day1_writer)
    # server-scan behind one cache: the Nodes tab, placement, Inventory and the KV VMs share it
    inventory = server_scan.cached_inventory(adapters.inventory, cache, ttl=ttl)

    # A cluster: placement always runs (ADR-0050), with MCE reads kept for seconds, else Git
    # and server-scan; every create starts provision-cluster (ADR-0042)
    placement = PlacementService(
        day1,
        sites,
        _cached_hub(adapters.hub, cache, PLACEMENT_TTL_SECONDS),
        inventory=inventory,
        min_free_pods=settings.placement_min_free_pods,
        specs=specs,
        infraenv_namespace=settings.mce_infraenv_namespace or None,
        record=metrics.observe_placement,
        used_agent_labels=owned.used_agent_labels,
    )
    clusters = ClusterService(
        day1,
        sites,
        specs,
        provisioner,
        machine_configs,
        naming=naming,
        provision=adapters.provision,
        placement=placement,
        owned=owned,
        policies=policies,
    )

    # A flavor's clusters: drift, sync, rollouts and imports, which ask day2 for add-ons
    drift = DriftService(
        clusters, specs, CachedDay2Addons(adapters.day2, cache, ttl=ttl), machine_configs, day1
    )
    sync = SyncService(
        clusters,
        specs,
        drift,
        machine_configs,
        provisioner,
        day1,
        rollout_writer,
        owned=owned,
        day2=adapters.day2_installs,
    )
    rollouts = RolloutService(
        clusters,
        specs,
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
        clusters, specs, drift, machine_configs, provisioner, adapters.day2_installs
    )

    # The MCE hubs: one cache of their reads for live status and the nodes view, shared by
    # every user (ADR-0041); InfraEnvs rarely change, so their list is kept longer (ADR-0040)
    hub = _cached_hub(adapters.hub, cache, min(ttl, HUB_TTL_SECONDS))
    infra_envs = _cached_hub(adapters.hub, cache, settings.mce_infraenv_cache_seconds)
    status = status_service(
        settings,
        hub,
        clusters,
        naming=naming,
        infra_envs=infra_envs,
        used_agent_labels=owned.used_agent_labels,
    )
    nodes = node_service(
        settings,
        hub,
        clusters,
        inventory=inventory,
        uninstall=adapters.uninstall,
        cache=cache,
        ttl=ttl,
    )
    configs, config_creation = config_service(
        day1=day1,
        specs_repo=specs_repo,
        clusters=clusters,
        specs=specs,
        machine_configs=machine_configs,
        policies=policies,
        naming=naming,
        specs_root=settings.specs_root_path,
        writer=day1_writer,
    )
    return Day1Context(
        clusters=clusters,
        sites=sites,
        specs=specs,
        approvals=ApprovalService(
            gitlab,
            repos,
            locks=FlavorLocks(specs, machine_configs, naming),
            owned=owned,
            specs=specs,
            policies=policies,
            freezes=freezes,
        ),
        audit=AuditService(repos),
        drift=drift,
        imports=imports,
        sync=sync,
        rollouts=rollouts,
        auth=_auth(settings, auth, adapters, session_tokens),
        repos=repos,
        machine_configs=machine_configs,
        network=NetworkService(
            clusters, segments_manager.network_ledger(adapters.ledger, cache, ttl=ttl)
        ),
        delete_workflow=Off(DELETE_WORKFLOW_OFF),
        nodes=nodes,
        status=status,
        webhook_secret=settings.gitlab_webhook_secret.get_secret_value(),
        status_poll_seconds=settings.day1_status_poll_seconds,
        segments_manager_ui_url=segments_manager.segments_manager_ui(settings),
        placement=placement,
        quick_links=quick_links_service(settings, sites),
        upgrades=upgrade_service(settings, adapters.upgrade, clusters, cache),
        scale=scale_service(
            settings, adapters.scale, clusters, guard=lambda w: FrozenScale(w, freezes)
        ),
        agent_labels=(
            AgentLabelsService(clusters, day1, owned.excluded_agent_labels)
            if owned.excluded_agent_labels
            else Off(AGENT_LABELS_OFF)
        ),
        inventory=inventory_service(
            settings,
            sites,
            clusters,
            inventory=inventory,
            hub=adapters.hub,
            workflows=adapters.add_server,
            cache=cache,
            policies=policies,
        ),
        mce_workflows=mce_workflow_service(
            settings, sites, inventory=inventory, workflows=adapters.mces, cache=cache
        ),
        mce_nodes=MceNodeService(sites, hub, inventory),
        platforms=platforms(settings, ledger=adapters.ledger, inventory=adapters.inventory),
        policies=PolicyService(
            policies,
            GitPolicyChanges(day1_writer),
            day1,
            clusters=clusters,
            sites=sites,
            specs=specs,
            machine_configs=machine_configs,
            inventory=inventory,
            clock=clock,
        ),
        cluster_policies=ClusterPolicyService(policies, clusters, machine_configs, clock=clock),
        freezes=freezes,
        configs=configs,
        config_creation=config_creation,
        kv_clusters=KvClusterService(
            day1,
            clusters,
            sites,
            specs,
            machine_configs,
            provision=adapters.provision,
            naming=naming,
            owned=owned,
            hub_infra_envs=None if isinstance(status, Off) else status.infra_envs,
            kv_flavor=settings.day1_kv_flavor,
        ),
        node_types=node_type_service(settings, sites, clusters, status, inventory),
        kv_vms=kv_vm_service(settings, clusters, day1, inventory, naming=naming),
        networks=network_imports(
            network,
            specs_root=settings.specs_root_path,
            reader_for=adapters.network_reader,
            metrics=metrics,
            clock=clock,
        ),
        network_export=NetworkExport(
            clusters,
            drift,
            sites,
            day1,
            specs_repo,
            adapters.charts,
            specs_root=settings.specs_root_path,
            naming=naming,
            status=None if isinstance(status, Off) else status,
            clock=clock,
        ),
        network_export_token=network.network_export_token.get_secret_value(),
    )


def _repositories(
    settings: Day1Settings, gitlab: GitLabPort, cache: TtlCache
) -> tuple[CachedRepository, CachedRepository]:
    """The day1 and specs repos, each read once per commit (ADR-0035)."""
    ttl = settings.day1_cache_ttl_seconds
    snapshots = RepoSnapshots(gitlab, cache, ttl=ttl)

    def repository(key: RepoKey, project: str) -> CachedRepository:
        return CachedRepository(
            gitlab, cache, key=key, project=project_ref(project), ttl=ttl, snapshots=snapshots
        )

    return (
        repository(RepoKey.DAY1, settings.day1_gitlab_project_id),
        repository(RepoKey.SPECS, settings.specs_gitlab_project_id),
    )


def _spec_catalog(
    settings: Day1Settings,
    gitlab: GitLabPort,
    specs_repo: CachedRepository,
    machine_configs: MachineConfigService,
    *,
    infra_envs: bool,
    clock: Clock,
    gate: WriteGate | None = None,
) -> SpecCatalog:
    """The flavors, whose changes are merge requests into the specs repo."""
    writer = MergeRequestWriter(
        gitlab, specs_repo, repo=Repo.SPECS, label="specs", clock=clock, gate=gate
    )
    return SpecCatalog(
        specs_repo,
        GitSpecChanges(writer, specs_root=settings.specs_root_path),
        machine_configs,
        specs_root=settings.specs_root_path,
        infra_envs=infra_envs,
    )


def _auth(
    settings: Day1Settings, auth: AuthSettings, adapters: Adapters, tokens: SessionTokens
) -> AuthService:
    """Logins: OpenShift OAuth, and the dev login where it is on."""
    dev_secret = settings.dev_auth_secret.get_secret_value() if settings.dev_auth_enabled else None
    return AuthService(
        tokens,
        identity=adapters.identity,
        admin_groups=auth.admin_groups,
        viewer_groups=auth.viewer_groups,
        dev_secret=dev_secret,
    )


def _frozen(adapters: Adapters, freezes: FreezeService) -> Adapters:
    """The workflows behind the change freeze (ADR-0079); Scale's is wrapped by its own wiring."""
    return replace(
        adapters,
        provision=FrozenProvision(adapters.provision, freezes),
        uninstall=FrozenUninstall(adapters.uninstall, freezes) if adapters.uninstall else None,
        add_server=FrozenAddServer(adapters.add_server, freezes) if adapters.add_server else None,
        mces=FrozenMceWorkflows(adapters.mces, freezes) if adapters.mces else None,
        upgrade=FrozenUpgrade(adapters.upgrade, freezes) if adapters.upgrade else None,
    )


def _cached_hub(hub: HubApi | None, cache: TtlCache, ttl: float) -> CachedHubApi | None:
    """``hub``'s reads kept in ``cache`` for ``ttl`` seconds; ``None`` without live status."""
    return CachedHubApi(hub, cache, ttl=ttl) if hub is not None else None
