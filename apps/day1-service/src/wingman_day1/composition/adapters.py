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
from wingman_day1.composition.closers import Close
from wingman_day1.composition.inventory import add_server_workflow
from wingman_day1.composition.mce_workflows import mce_workflows
from wingman_day1.composition.scale import scale_workflow
from wingman_day1.composition.upgrades import upgrade_workflow
from wingman_day1.domain.handoff.sources import ImportSource
from wingman_day1.infrastructure.day2.adapter import HttpDay2Addons, HttpDay2Installs
from wingman_day1.infrastructure.hub.access import load_mce_access
from wingman_day1.infrastructure.hub.adapter import HttpHubApi
from wingman_day1.infrastructure.networks.readers import reader_for
from wingman_day1.infrastructure.null import NullIdentityProvider
from wingman_day1.infrastructure.openshift_oauth import OpenShiftOAuth
from wingman_day1.integrations.segments_manager import compose as segments_manager
from wingman_day1.integrations.segments_manager.ports import SegmentLedger
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.auth import IdentityProvider
from wingman_day1.ports.day2 import Day2Addons, Day2Charts, Day2Installs
from wingman_day1.ports.hub import HubApi
from wingman_day1.ports.networks import SeriesReader
from wingman_day1.ports.workflows import (
    AddServerWorkflow,
    MceWorkflows,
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
    identity: IdentityProvider = field(default_factory=NullIdentityProvider)
    """OpenShift OAuth; without it, the null adapter that refuses every OAuth login."""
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
    mces: MceWorkflows | None = None
    """create-upi-cluster and add-server-to-upi wherever the orchestrator is (ADR-0082)."""
    upgrade: UpgradeWorkflow | None = None
    """The upgrade-cluster workflow; ``None`` unless ``DAY1_UPGRADES`` (ADR-0055)."""
    scale: ScaleWorkflow | None = None
    """The update-nodepool workflow; ``None`` while Scale is off (ADR-0062)."""
    charts: Day2Charts | None = None
    """day2's answer about a cluster's add-ons, for the export (ADR-0081); ``None``: not asked."""
    network_reader: Callable[[ImportSource], SeriesReader] = reader_for
    """Builds a run's reader of another network's series (ADR-0081); tests read an app instead."""
    closers: tuple[Close, ...] = field(default=())
    """What the app closes at shutdown: each adapter that holds a connection."""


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
    closers: list[Close] = []
    gitlab = _gitlab(runtime, clock=clock, closers=closers)
    day2, day2_installs = _day2(
        settings,
        service_token=service_token,
        installs_token=installs_token,
        metrics=metrics,
        closers=closers,
    )
    hub = _hub(settings, metrics=metrics, closers=closers)
    identity = _identity(settings, metrics=metrics, closers=closers)
    fake_hub, inventory, uninstall = platform.fleet_adapters(
        settings, metrics=metrics, clock=clock, closers=closers
    )
    ledger = segments_manager.segment_ledger(settings, metrics=metrics, closers=closers)
    provision = platform.provision_workflow(settings, metrics=metrics, clock=clock, closers=closers)
    upgrade = upgrade_workflow(settings, metrics=metrics, clock=clock, closers=closers)
    scale = scale_workflow(settings, metrics=metrics, clock=clock, closers=closers)
    add_server = add_server_workflow(
        settings, inventory=inventory, metrics=metrics, clock=clock, closers=closers
    )
    mces = mce_workflows(
        settings,
        inventory=inventory,
        fake_hub=fake_hub,
        metrics=metrics,
        clock=clock,
        closers=closers,
    )
    return Adapters(
        gitlab=InstrumentedGitLab(gitlab, metrics),
        day2=day2,
        provision=provision,
        hub=fake_hub or hub,
        identity=identity,
        inventory=inventory,
        uninstall=uninstall,
        ledger=ledger,
        day2_installs=day2_installs,
        add_server=add_server,
        mces=mces,
        upgrade=upgrade,
        scale=scale,
        charts=day2,
        closers=tuple(closers),
    )


def _gitlab(runtime: RuntimeSettings, *, clock: Clock, closers: list[Close]) -> GitLabPort:
    """GitLab over HTTP; with ``WINGMAN_GIT_BACKEND=fake``, in memory and seeded."""
    if runtime.git_backend is GitBackend.FAKE:
        from wingman_core.testing.fixtures import (
            default_fixture_root,
            load_fixture_projects,
            seed_fake,
        )

        fake = InMemoryGitLab(clock=clock)
        seed_fake(fake, load_fixture_projects(runtime.fixtures_dir or default_fixture_root()))
        return fake
    adapter = GitLabHttpAdapter(build_client(GitLabSettings()))
    closers.append(adapter.aclose)
    return adapter


def _day2(
    settings: Day1Settings,
    *,
    service_token: Callable[[], str],
    installs_token: Callable[[User], str] | None,
    metrics: WingmanMetrics,
    closers: list[Close],
) -> tuple[HttpDay2Addons, Day2Installs | None]:
    """day2's reads as day1 itself, and its install MRs as the user who asks (none without)."""
    url = str(settings.day2_service_url)
    addons = HttpDay2Addons(
        base_url=url,
        token=service_token,
        timeout_seconds=settings.day2_timeout_seconds,
        metrics=metrics,
    )
    closers.append(addons.aclose)
    if installs_token is None:
        return addons, None
    installs = HttpDay2Installs(base_url=url, token=installs_token, metrics=metrics)
    closers.append(installs.aclose)
    return addons, installs


def _hub(settings: Day1Settings, *, metrics: WingmanMetrics, closers: list[Close]) -> HubApi | None:
    """The MCE hubs' API with ``CLUSTER_STATUS_ENABLED`` (the fake fleet brings its own)."""
    if not settings.cluster_status_enabled or settings.day1_fake_fleet:
        return None
    access = load_mce_access(settings.mce_tokens_file)
    hub = HttpHubApi(
        tokens=access.tokens,
        urls=access.urls,
        domain=settings.mce_api_domain,
        verify=settings.mce_tls_verify,
        timeout_seconds=settings.mce_timeout_seconds,
        metrics=metrics,
    )
    closers.append(hub.aclose)
    return hub


def _identity(
    settings: Day1Settings, *, metrics: WingmanMetrics, closers: list[Close]
) -> IdentityProvider:
    """OpenShift OAuth when its API host and client are set; else none (dev login only)."""
    if not (settings.openshift_api_host and settings.openshift_oauth_client_id):
        return NullIdentityProvider()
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
    return oauth
