"""Route dependencies: they only retrieve what the composition root built (server-scan's pattern).

``composition.app.create_app`` puts one :class:`Day1Context` on ``app.state.day1``; tests
build their own with fakes. Nothing here constructs a client. A feature this
deployment runs without is :class:`Off` in the context, and its dependency
answers the 501 before the route reads the request.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request

from wingman_core.web.errors import FeatureDisabled
from wingman_day1.application.agent_labels import AgentLabelsService
from wingman_day1.application.approvals import ApprovalService, RepoKey
from wingman_day1.application.audit import AuditService
from wingman_day1.application.auth import AuthService
from wingman_day1.application.cluster_policies import ClusterPolicyService
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.config_create import ConfigCreation
from wingman_day1.application.configs import ConfigService
from wingman_day1.application.drift import DriftService
from wingman_day1.application.freezes import FreezeService
from wingman_day1.application.imports.service import ImportService
from wingman_day1.application.inventory import InventoryService
from wingman_day1.application.kv_clusters import KvClusterService
from wingman_day1.application.kv_vms import KvVmService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.mce_own_nodes import MceNodeService
from wingman_day1.application.mce_workflows import MceWorkflowService
from wingman_day1.application.network import NetworkService
from wingman_day1.application.network_export import NetworkExport
from wingman_day1.application.network_imports import NetworkImports
from wingman_day1.application.node_types import NodeTypeService
from wingman_day1.application.nodes import NodeService
from wingman_day1.application.placement import PlacementService
from wingman_day1.application.policies import PolicyService
from wingman_day1.application.quick_links import QuickLinksService
from wingman_day1.application.rollouts import RolloutService
from wingman_day1.application.scale import ScaleService
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.application.status import StatusService
from wingman_day1.application.sync import SyncService
from wingman_day1.application.upgrades import UpgradeService
from wingman_day1.domain.platforms import Platform
from wingman_day1.ports.repos import RepoReads
from wingman_day1.ports.workflows import ClusterDeleteWorkflow


@dataclass(frozen=True, slots=True)
class Off:
    """A feature this deployment runs without, in its use case's place in the context.

    Each route that needs it answers 501 ``FEATURE_DISABLED`` with ``why``
    (ADR-0004) before it reads the request. The composition root, which turns
    the feature off, says why: which setting, or what does not exist yet.
    """

    why: str


@dataclass(frozen=True, slots=True)
class Day1Context:
    """Every use case the routes call, built once per app; none is ``None``."""

    clusters: ClusterService
    sites: SiteCatalog
    specs: SpecCatalog
    approvals: ApprovalService
    audit: AuditService
    drift: DriftService
    imports: ImportService
    sync: SyncService
    rollouts: RolloutService
    """A flavor's new version, one MR per cluster (ADR-0044)."""
    auth: AuthService
    repos: Mapping[RepoKey, RepoReads]
    machine_configs: MachineConfigService
    network: NetworkService
    """A cluster's network from its file; segments-manager adds the EPG when it is configured."""
    placement: PlacementService
    """MCE placement, which runs with live reads off too (ADR-0050)."""
    quick_links: QuickLinksService
    """The Quick Links page (ADR-0052)."""
    kv_clusters: KvClusterService
    """A new KV cluster on a seed (ADR-0069)."""
    mce_workflows: MceWorkflowService
    """A new Customer MCE and an MCE's nodes, by workflow; it says what is off (ADR-0082)."""
    mce_nodes: MceNodeService
    """An MCE's own nodes, from its hub or server-scan (ADR-0082)."""
    node_types: NodeTypeService
    """Node types and zones, from a hub or the day1 repo (ADR-0072)."""
    platforms: tuple[Platform, ...]
    """segments-manager's and server-scan's own UIs, the sidebar's links out (ADR-0067)."""
    policies: PolicyService
    """The platform's policies, files in the day1 repo (ADR-0076)."""
    cluster_policies: ClusterPolicyService
    """One cluster against the policies: its nodes against each limit (ADR-0076)."""
    freezes: FreezeService
    """Change freezes (ADR-0079): the board the pages show; every write is checked by them."""
    configs: ConfigService
    """Every machine config and tuning profile, what uses it, and its delete (ADR-0077)."""
    config_creation: ConfigCreation
    """New machine config: its rules and its MR (ADR-0077's 2026-12-18 amendment)."""
    status: StatusService | Off
    """Live status; off with ``CLUSTER_STATUS_ENABLED=false`` (no MCE hub)."""
    nodes: NodeService | Off
    """A cluster's nodes, read from the MCE hubs: off with live status (ADR-0038)."""
    delete_workflow: ClusterDeleteWorkflow | Off
    """Off until the delete-cluster workflow exists (ADR-0033)."""
    upgrades: UpgradeService | Off
    """Off with ``DAY1_UPGRADES=false`` (ADR-0055)."""
    scale: ScaleService | Off
    """Off with ``DAY1_SCALE_NODEPOOLS=false``, or without an orchestrator (ADR-0062)."""
    agent_labels: AgentLabelsService | Off
    """A cluster's excluded Agent labels MR; off with no keys to exclude (ADR-0065)."""
    inventory: InventoryService | Off
    """Inventory Management; off without server-scan (``SERVER_SCAN_URL``, ADR-0057)."""
    kv_vms: KvVmService | Off
    """A KV cluster's VMs, from server-scan; off without it (ADR-0074)."""
    webhook_secret: str
    """``GITLAB_WEBHOOK_SECRET``; empty, the webhook route answers 404."""
    segments_manager_ui_url: str
    """Where a cluster links to segments-manager's UI; empty, it carries no link."""
    networks: NetworkImports
    """The other networks this install imports and the copies held (ADR-0081); none by default."""
    network_export: NetworkExport
    """What ``GET /export/metrics`` carries once ``NETWORK_EXPORT_ENABLED`` mounts it (ADR-0081)."""
    network_export_token: str
    """``NETWORK_EXPORT_TOKEN``: the bearer the export asks for; empty, it asks for none."""
    status_poll_seconds: float
    """How often the live status stream reads again."""


def day1_context(request: Request) -> Day1Context:
    """The app's context."""
    return request.app.state.day1


Context = Annotated[Day1Context, Depends(day1_context)]


def on[T](feature: T | Off) -> T:
    """``feature``'s use case, or its 501 when this deployment runs without it."""
    if isinstance(feature, Off):
        raise FeatureDisabled(feature.why)
    return feature


def status_service(context: Context) -> StatusService:
    """Live status (ADR-0041)."""
    return on(context.status)


def delete_workflow(context: Context) -> ClusterDeleteWorkflow:
    """The delete-cluster workflow (ADR-0033)."""
    return on(context.delete_workflow)


def node_service(context: Context) -> NodeService:
    """A cluster's nodes (ADR-0038)."""
    return on(context.nodes)


def placement_service(context: Context) -> PlacementService:
    """MCE placement (ADR-0050)."""
    return context.placement


def quick_links_service(context: Context) -> QuickLinksService:
    """Quick Links (ADR-0052)."""
    return context.quick_links


def upgrade_service(context: Context) -> UpgradeService:
    """Upgrades through the upgrade-cluster workflow (ADR-0055)."""
    return on(context.upgrades)


def scale_service(context: Context) -> ScaleService:
    """Scaling NodePools through the update-nodepool workflow (ADR-0062)."""
    return on(context.scale)


def agent_labels_service(context: Context) -> AgentLabelsService:
    """A cluster's excluded Agent labels merge request (ADR-0065)."""
    return on(context.agent_labels)


def inventory_service(context: Context) -> InventoryService:
    """Inventory Management (ADR-0057)."""
    return on(context.inventory)


def kv_cluster_service(context: Context) -> KvClusterService:
    """A new KV cluster on a seed (ADR-0069)."""
    return context.kv_clusters


def kv_vm_service(context: Context) -> KvVmService:
    """A KV cluster's VMs (ADR-0074)."""
    return on(context.kv_vms)


def mce_workflow_service(context: Context) -> MceWorkflowService:
    """Creating MCEs and adding their nodes (ADR-0082)."""
    return context.mce_workflows


def mce_node_service(context: Context) -> MceNodeService:
    """An MCE's own nodes (ADR-0082)."""
    return context.mce_nodes


def node_type_service(context: Context) -> NodeTypeService:
    """Node types and zones (ADR-0072)."""
    return context.node_types


AgentLabels = Annotated[AgentLabelsService, Depends(agent_labels_service)]
DeleteWorkflow = Annotated[ClusterDeleteWorkflow, Depends(delete_workflow)]
Inventory = Annotated[InventoryService, Depends(inventory_service)]
KvClusters = Annotated[KvClusterService, Depends(kv_cluster_service)]
KvVms = Annotated[KvVmService, Depends(kv_vm_service)]
MceNodes = Annotated[MceNodeService, Depends(mce_node_service)]
MceWorkflowUse = Annotated[MceWorkflowService, Depends(mce_workflow_service)]
Nodes = Annotated[NodeService, Depends(node_service)]
NodeTypes = Annotated[NodeTypeService, Depends(node_type_service)]
Placements = Annotated[PlacementService, Depends(placement_service)]
QuickLinks = Annotated[QuickLinksService, Depends(quick_links_service)]
Scale = Annotated[ScaleService, Depends(scale_service)]
Status = Annotated[StatusService, Depends(status_service)]
Upgrades = Annotated[UpgradeService, Depends(upgrade_service)]
