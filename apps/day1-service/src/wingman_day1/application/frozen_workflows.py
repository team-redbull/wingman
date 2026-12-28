"""The orchestrator's workflows behind the change freeze (ADR-0079): a start in scope is refused.

Each wrapper is the workflow's own port, so every use case that starts one
(a create and a KV cluster's create through provision-cluster, an uninstall,
Install servers, a new MCE and a node of one, an upgrade and the decisions
that move it on, Scale) passes the check without knowing of it. Reads pass
through. A decision that holds a run back (pause, abort) or a proposal
rejected stays allowed: a freeze stops change, never safety.
"""

from __future__ import annotations

from wingman_day1.application.freezes import FreezeService
from wingman_day1.domain.add_server import AddServerRequest, AddServerRun, AddServerStart, ListedRun
from wingman_day1.domain.mce_workflows import AddNodesRequest, CreateMceRequest, MceRun, RunKind
from wingman_day1.domain.scale import ScaleRequest, ScaleRun
from wingman_day1.domain.servers import RunSummary
from wingman_day1.domain.upgrades import (
    UPGRADE_WORKFLOW_PREFIX,
    UpgradeDecision,
    UpgradeRequest,
    UpgradeRun,
    UpgradeTargets,
)
from wingman_day1.domain.workflows import ProvisionRun, WorkflowRun
from wingman_day1.ports.workflows import (
    AddServerWorkflow,
    MceWorkflows,
    ProvisionWorkflow,
    ScaleWorkflow,
    UninstallWorkflow,
    UpgradeWorkflow,
)

HOLDING_BACK = frozenset({UpgradeDecision.PAUSE, UpgradeDecision.ABORT})
"""Decisions that stop a run moving on: allowed in a freeze."""


class FrozenProvision:
    """``ProvisionWorkflow``: a create (or a KV cluster's) on an MCE in scope is refused."""

    def __init__(self, inner: ProvisionWorkflow, freezes: FreezeService) -> None:
        """Start through ``inner`` once ``freezes`` allows it."""
        self._inner = inner
        self._freezes = freezes

    async def start(self, *, cluster: str, mce: str, content: str) -> ProvisionRun:
        """See ProvisionWorkflow.start."""
        await self._freezes.require_mce(mce)
        return await self._inner.start(cluster=cluster, mce=mce, content=content)

    async def run(self, workflow_id: str) -> ProvisionRun | None:
        """See ProvisionWorkflow.run."""
        return await self._inner.run(workflow_id)


class FrozenUninstall:
    """``UninstallWorkflow``: an uninstall on an MCE in scope is refused."""

    def __init__(self, inner: UninstallWorkflow, freezes: FreezeService) -> None:
        """Start through ``inner`` once ``freezes`` allows it."""
        self._inner = inner
        self._freezes = freezes

    async def runs(self) -> list[RunSummary]:
        """See UninstallWorkflow.runs."""
        return await self._inner.runs()

    async def run(self, workflow_id: str) -> WorkflowRun | None:
        """See UninstallWorkflow.run."""
        return await self._inner.run(workflow_id)

    async def start(self, *, server_name: str, mce: str, namespace: str | None) -> WorkflowRun:
        """See UninstallWorkflow.start."""
        await self._freezes.require_mce(mce)
        return await self._inner.start(server_name=server_name, mce=mce, namespace=namespace)


class FrozenAddServer:
    """``AddServerWorkflow``: Install servers on an MCE in scope is refused."""

    def __init__(self, inner: AddServerWorkflow, freezes: FreezeService) -> None:
        """Start through ``inner`` once ``freezes`` allows it."""
        self._inner = inner
        self._freezes = freezes

    async def runs(self) -> list[ListedRun]:
        """See AddServerWorkflow.runs."""
        return await self._inner.runs()

    async def run(self, workflow_id: str) -> AddServerRun | None:
        """See AddServerWorkflow.run."""
        return await self._inner.run(workflow_id)

    async def start(self, request: AddServerRequest) -> AddServerStart:
        """See AddServerWorkflow.start."""
        await self._freezes.require_mce(request.mce)
        return await self._inner.start(request)


class FrozenMceWorkflows:
    """``MceWorkflows``: a new MCE at a site in scope, a node of an MCE in scope, are refused."""

    def __init__(self, inner: MceWorkflows, freezes: FreezeService) -> None:
        """Start through ``inner`` once ``freezes`` allows it."""
        self._inner = inner
        self._freezes = freezes

    async def runs(self, kind: RunKind) -> list[ListedRun]:
        """See MceWorkflows.runs."""
        return await self._inner.runs(kind)

    async def run(self, workflow_id: str) -> MceRun | None:
        """See MceWorkflows.run."""
        return await self._inner.run(workflow_id)

    async def create(self, request: CreateMceRequest) -> str:
        """See MceWorkflows.create: judged by its site, since the MCE has no folder yet."""
        await self._freezes.require_new_mce(request.site, request.name)
        return await self._inner.create(request)

    async def add_nodes(self, request: AddNodesRequest) -> AddServerStart:
        """See MceWorkflows.add_nodes."""
        await self._freezes.require_mce(request.mce)
        return await self._inner.add_nodes(request)


class FrozenScale:
    """``ScaleWorkflow``: a scale of a cluster on an MCE in scope is refused."""

    def __init__(self, inner: ScaleWorkflow, freezes: FreezeService) -> None:
        """Start through ``inner`` once ``freezes`` allows it."""
        self._inner = inner
        self._freezes = freezes

    async def start(self, request: ScaleRequest) -> ScaleRun:
        """See ScaleWorkflow.start."""
        await self._freezes.require_mce(request.mce_cluster)
        return await self._inner.start(request)

    async def run(self, workflow_id: str) -> ScaleRun | None:
        """See ScaleWorkflow.run."""
        return await self._inner.run(workflow_id)


class FrozenUpgrade:
    """``UpgradeWorkflow``: a start, and a decision that moves a run on, are refused in scope."""

    def __init__(self, inner: UpgradeWorkflow, freezes: FreezeService) -> None:
        """Start and decide through ``inner`` once ``freezes`` allows it."""
        self._inner = inner
        self._freezes = freezes

    async def targets(self, cluster: str) -> UpgradeTargets:
        """See UpgradeWorkflow.targets."""
        return await self._inner.targets(cluster)

    async def start(self, request: UpgradeRequest) -> UpgradeRun:
        """See UpgradeWorkflow.start."""
        await self._freezes.require_cluster(request.cluster)
        return await self._inner.start(request)

    async def run(self, workflow_id: str) -> UpgradeRun | None:
        """See UpgradeWorkflow.run."""
        return await self._inner.run(workflow_id)

    async def runs(self) -> list[ListedRun]:
        """See UpgradeWorkflow.runs."""
        return await self._inner.runs()

    async def decide(
        self,
        workflow_id: str,
        decision: UpgradeDecision,
        *,
        by: str,
        reason: str | None = None,
        nodepool: str | None = None,
    ) -> None:
        """See UpgradeWorkflow.decide: pause and abort stay allowed."""
        if decision not in HOLDING_BACK:
            await self._freezes.require_cluster(workflow_id.removeprefix(UPGRADE_WORKFLOW_PREFIX))
        await self._inner.decide(workflow_id, decision, by=by, reason=reason, nodepool=nodepool)

    async def decide_action(
        self, workflow_id: str, action_id: str, *, approve: bool, by: str
    ) -> None:
        """See UpgradeWorkflow.decide_action: a rejection stays allowed."""
        if approve:
            await self._freezes.require_cluster(workflow_id.removeprefix(UPGRADE_WORKFLOW_PREFIX))
        await self._inner.decide_action(workflow_id, action_id, approve=approve, by=by)
