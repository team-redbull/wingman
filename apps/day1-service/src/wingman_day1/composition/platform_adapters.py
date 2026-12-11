"""The platform services' adapters: part of the composition root.

The workflows orchestrator's provision and uninstall workflows (ADR-0042,
ADR-0038) and server-scan, real or none; or, with ``DAY1_FAKE_FLEET``
(development only), their fakes from ``dev/fleet-fixtures``. Provision is
never none: without the orchestrator (development and tests only, which
``check_runtime`` enforces) the in-memory provision-cluster stands in.
server-scan's HTTP adapter is built by its integration's ``compose``, its fake
is the integration's ``infrastructure/fake.py`` seeded by
``infrastructure/fakes/fleet.py``; segments-manager's adapter is its
integration's ``compose`` too. ``adapters.build_adapters`` calls these;
nothing else does.
"""

from __future__ import annotations

import logging

from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock
from wingman_day1.composition.closers import Close
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.infrastructure.workflows.provision import HttpProvisionWorkflow
from wingman_day1.infrastructure.workflows.uninstall import HttpUninstallWorkflow
from wingman_day1.integrations.server_scan.compose import http_inventory
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.hub import HubApi
from wingman_day1.ports.workflows import ProvisionWorkflow, UninstallWorkflow
from wingman_day1.settings import Day1Settings

logger = logging.getLogger(__name__)


def provision_workflow(
    settings: Day1Settings, *, metrics: WingmanMetrics, clock: Clock, closers: list[Close]
) -> ProvisionWorkflow:
    """The provision-cluster workflow every create starts (ADR-0042).

    With the fake fleet, or without ``WORKFLOWS_API_URL`` (outside production
    only), the in-memory one.
    """
    if settings.day1_fake_fleet or not settings.workflows_api_url:
        from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow

        if not settings.day1_fake_fleet:
            logger.warning(
                "WORKFLOWS_API_URL is empty: creates start an in-memory provision-cluster "
                "that writes nothing (development only)"
            )
        return FakeProvisionWorkflow(clock=clock)
    workflow = HttpProvisionWorkflow(
        base_url=settings.workflows_api_url,
        verify=settings.workflows_tls_verify,
        timeout_seconds=settings.workflows_timeout_seconds,
        metrics=metrics,
    )
    closers.append(workflow.aclose)
    return workflow


def fleet_adapters(
    settings: Day1Settings, *, metrics: WingmanMetrics, clock: Clock, closers: list[Close]
) -> tuple[HubApi | None, ServerInventory | None, UninstallWorkflow | None]:
    """server-scan and the orchestrator, real or none; or the fake fleet (ADR-0038).

    The fake fleet is both fakes and a fake MCE, which then also serves live
    status and InfraEnvs; its server-scan also lists the KV clusters' VMs (ADR-0074).
    """
    if settings.day1_fake_fleet:
        from wingman_day1.infrastructure.fakes.fleet import FakeUninstallWorkflow, load_fleet
        from wingman_day1.infrastructure.fakes.mce import default_mce_file, load_fake_mce
        from wingman_day1.integrations.server_scan.infrastructure.fake import (
            FakeServerInventory,
            default_fleet_file,
            default_vms_file,
            load_vms,
        )

        rows, runs = load_fleet(default_fleet_file())
        fake = FakeServerInventory(rows, vms=load_vms(default_vms_file()))
        workflow = FakeUninstallWorkflow(fake, clock=clock, runs=runs)
        naming = HostedClusterNaming(settings.day1_cluster_name_strip_prefix)
        mce = load_fake_mce(default_mce_file(), servers=rows, naming=naming)
        workflow.after_uninstall(mce.free_server)
        return mce, fake, workflow
    inventory = http_inventory(settings, metrics=metrics, closers=closers)
    uninstall: UninstallWorkflow | None = None
    if settings.workflows_api_url:
        orchestrator = HttpUninstallWorkflow(
            base_url=settings.workflows_api_url,
            verify=settings.workflows_tls_verify,
            timeout_seconds=settings.workflows_timeout_seconds,
            metrics=metrics,
        )
        closers.append(orchestrator.aclose)
        uninstall = orchestrator
    return None, inventory, uninstall
