"""The outside world as ports: what ``create_app`` wires, real or (in tests) fakes.

``WINGMAN_GIT_BACKEND=fake`` runs on an in-memory GitLab seeded from
``dev/gitlab-fixtures`` (local development and E2E); settings refuse it in
production (ADR-0009). ``DAY1_FAKE_FLEET=true`` does the same for the MCE
hubs, server-scan, the workflows orchestrator and segments-manager, from
``dev/fleet-fixtures``, in development only (ADR-0038, ADR-0039, ADR-0052).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.infrastructure.gitlab import GitLabHttpAdapter
from wingman_core.infrastructure.gitlab.http import build_client
from wingman_core.observability.instrumented_gitlab import InstrumentedGitLab
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock, system_clock
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.settings import GitBackend, GitLabSettings, RuntimeSettings
from wingman_day1.composition import platform_adapters as platform
from wingman_day1.composition.inventory import add_server_workflow
from wingman_day1.composition.scale import scale_workflow
from wingman_day1.infrastructure.day2.adapter import HttpDay2Addons, HttpDay2Installs
from wingman_day1.infrastructure.hub.access import load_mce_access
from wingman_day1.infrastructure.hub.adapter import HttpHubApi
from wingman_day1.infrastructure.openshift_oauth import OpenShiftOAuth
from wingman_day1.integrations.segments_manager import compose as segments_manager
from wingman_day1.integrations.segments_manager.ports import SegmentLedger
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports import (
    AddServerWorkflow,
    ClusterDeleteWorkflow,
    Day2Addons,
    Day2Installs,
    HubApi,
    IdentityProvider,
    ProvisionWorkflow,
    ScaleWorkflow,
    UninstallWorkflow,
    UpgradeWorkflow,
)
from wingman_day1.settings import Day1Settings


@dataclass(frozen=True, slots=True)
class Adapters:
    """The outside world, as ports. Tests pass fakes; ``build_adapters`` the real ones."""

    gitlab: GitLabPort
    day2: Day2Addons
    provision: ProvisionWorkflow
    """The provision-cluster workflow every create starts (ADR-0042)."""
    hub: HubApi | None = None
    """``None`` when ``CLUSTER_STATUS_ENABLED`` is off (the fake MCE with ``DAY1_FAKE_FLEET``)."""
    identity: IdentityProvider | None = None
    """``None`` when OpenShift OAuth is not configured (dev login only)."""
    delete_workflow: ClusterDeleteWorkflow | None = None
    """``None`` until the delete-cluster workflow exists (ADR-0033)."""
    inventory: ServerInventory | None = None
    """server-scan; ``None`` when ``SERVER_SCAN_URL`` is empty (ADR-0038)."""
    uninstall: UninstallWorkflow | None = None
    """The orchestrator's uninstall workflow; ``None`` when ``WORKFLOWS_API_URL`` is empty."""
    ledger: SegmentLedger | None = None
    """segments-manager; ``None`` when ``SEGMENTS_MANAGER_URL`` is empty (ADR-0039)."""
    day2_installs: Day2Installs | None = None
    """Day2 opening add-on MRs: a rollout's, a sync's, an import's; ``None``: none are asked."""
    add_server: AddServerWorkflow | None = None
    """The add-server-to-mce workflow wherever the orchestrator is (ADR-0057)."""
    upgrade: UpgradeWorkflow | None = None
    """The upgrade-cluster workflow; ``None`` unless ``DAY1_UPGRADES`` (ADR-0055)."""
    scale: ScaleWorkflow | None = None
    """The update-nodepool workflow; ``None`` while Scale is off (ADR-0062)."""
    closers: tuple[platform.Close, ...] = field(default=())


def build_adapters(
    settings: Day1Settings,
    runtime: RuntimeSettings,
    *,
    metrics: WingmanMetrics,
    service_token: Callable[[], str],
    installs_token: Callable[[User], str] | None = None,
    clock: Clock = system_clock,
) -> Adapters:
    """The real adapters for these settings (or the in-memory GitLab, for ``fake``).

    ``service_token`` mints day1's own short-lived session towards day2; ``installs_token``
    the one it asks day2 to install add-ons with, as the user it asks for (ADR-0044).
    """
    closers: list[platform.Close] = []
    if runtime.git_backend is GitBackend.FAKE:
        from wingman_core.testing.fixtures import (
            default_fixture_root,
            load_fixture_projects,
            seed_fake,
        )

        fake = InMemoryGitLab(clock=clock)
        root = runtime.fixtures_dir or default_fixture_root()
        seed_fake(fake, load_fixture_projects(root))
        inner: GitLabPort = fake
    else:
        adapter = GitLabHttpAdapter(build_client(GitLabSettings()))
        closers.append(adapter.aclose)
        inner = adapter
    day2_url = str(settings.day2_service_url)
    day2 = HttpDay2Addons(
        base_url=day2_url,
        token=service_token,
        timeout_seconds=settings.day2_timeout_seconds,
        metrics=metrics,
    )
    closers.append(day2.aclose)
    day2_installs: Day2Installs | None = None
    if installs_token is not None:
        installs = HttpDay2Installs(base_url=day2_url, token=installs_token, metrics=metrics)
        closers.append(installs.aclose)
        day2_installs = installs
    hub: HubApi | None = None
    if settings.cluster_status_enabled and not settings.day1_fake_fleet:
        access = load_mce_access(settings.mce_tokens_file)
        hub_api = HttpHubApi(
            tokens=access.tokens,
            urls=access.urls,
            domain=settings.mce_api_domain,
            verify=settings.mce_tls_verify,
            timeout_seconds=settings.mce_timeout_seconds,
            metrics=metrics,
        )
        closers.append(hub_api.aclose)
        hub = hub_api
    identity: IdentityProvider | None = None
    if settings.openshift_api_host and settings.openshift_oauth_client_id:
        oauth = OpenShiftOAuth(
            oauth_host=settings.openshift_oauth_host,
            api_host=settings.openshift_api_host,
            client_id=settings.openshift_oauth_client_id,
            client_secret=settings.openshift_oauth_client_secret,
            redirect_uri=settings.openshift_oauth_redirect_uri,
            verify=settings.openshift_tls_verify,
            timeout_seconds=settings.openshift_timeout_seconds,
            metrics=metrics,
        )
        closers.append(oauth.aclose)
        identity = oauth
    fake_hub, inventory, uninstall = platform.fleet_adapters(
        settings, metrics=metrics, clock=clock, closers=closers
    )
    return Adapters(
        gitlab=InstrumentedGitLab(inner, metrics),
        day2=day2,
        hub=fake_hub or hub,
        identity=identity,
        inventory=inventory,
        uninstall=uninstall,
        ledger=segments_manager.segment_ledger(settings, metrics=metrics, closers=closers),
        provision=platform.provision_workflow(
            settings, metrics=metrics, clock=clock, closers=closers
        ),
        upgrade=platform.upgrade_workflow(settings, metrics=metrics, clock=clock, closers=closers),
        scale=scale_workflow(settings, metrics=metrics, clock=clock, closers=closers),
        add_server=add_server_workflow(
            settings, inventory=inventory, metrics=metrics, clock=clock, closers=closers
        ),
        day2_installs=day2_installs,
        closers=tuple(closers),
    )
