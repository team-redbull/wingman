"""The orchestrator's workflows Wingman starts and reads.

The workflows own their procedures and checks; Wingman starts a run and
reads how it is going. Each has an adapter in
``wingman_day1.infrastructure.workflows``.
"""

from __future__ import annotations

from typing import Protocol

from wingman_core.domain.users import User
from wingman_day1.domain.add_server import (
    AddServerRequest,
    AddServerRun,
    AddServerStart,
    ListedRun,
)
from wingman_day1.domain.mce_workflows import AddNodesRequest, CreateMceRequest, MceRun, RunKind
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.scale import ScaleRequest, ScaleRun
from wingman_day1.domain.servers import RunSummary
from wingman_day1.domain.upgrades import UpgradeDecision, UpgradeRequest, UpgradeRun, UpgradeTargets
from wingman_day1.domain.workflows import ProvisionRun, WorkflowRun


class ProvisionWorkflow(Protocol):
    """The orchestrator's ``provision-cluster`` workflow (ADR-0042).

    It takes the cluster file, reserves the segment, pushes the file on its
    own branch, opens the merge request, waits for the merge and registers
    the cluster in day2. Wingman starts a run and reads how it is going.
    """

    async def start(self, *, cluster: str, mce: str, content: str) -> ProvisionRun:
        """Start provisioning ``cluster`` (no ``ocp4-``) in MCE folder ``mce`` from ``content``.

        Never retried (ADR-0006). Raises ``ProvisionAlreadyRunningError``
        while a run for the cluster is going, ``ProvisionRefusedError`` for a
        name or file the orchestrator refuses, ``WorkflowsUnavailableError``
        when nothing was started, and ``AmbiguousStartError`` when it was
        sent but the answer was lost.
        """
        ...

    async def run(self, workflow_id: str) -> ProvisionRun | None:
        """One run's status, phase, merge request and error; ``None`` when there is none."""
        ...


class ClusterDeleteWorkflow(Protocol):
    """The delete-cluster workflow (ADR-0033). Not built yet: no adapter exists.

    It owns the ordered teardown: drain, remove the cluster's files, wait for
    ArgoCD to prune, wait for the released nodes to be wiped, delete the DHCP
    scope, and release the segment last.
    """

    async def latest_run(self, ref: ClusterRef) -> WorkflowRun | None:
        """The newest run for ``ref``, or ``None`` when it never ran."""
        ...

    async def start(self, ref: ClusterRef, *, requested_by: User) -> WorkflowRun:
        """Start a run for ``ref``; the orchestrator refuses a second one while one runs."""
        ...


class UninstallWorkflow(Protocol):
    """The orchestrator's ``uninstall-server-from-hc`` workflow (ADR-0038).

    The workflow owns the procedure and its checks; Wingman only starts a run
    and reads how it is going. Reads raise ``WorkflowsUnavailableError``.
    """

    async def runs(self) -> list[RunSummary]:
        """The newest uninstall runs of the whole fleet, newest first."""
        ...

    async def run(self, workflow_id: str) -> WorkflowRun | None:
        """One run's status, step and error; ``None`` when the orchestrator has no such run."""
        ...

    async def start(self, *, server_name: str, mce: str, namespace: str | None) -> WorkflowRun:
        """Start an uninstall of one server. Never retried (ADR-0006).

        Raises ``UninstallAlreadyRunningError`` while one runs for the server,
        ``WorkflowsUnavailableError`` when nothing was started, and
        ``AmbiguousStartError`` when it was sent but the answer was lost.
        """
        ...


class AddServerWorkflow(Protocol):
    """The orchestrator's ``add-server-to-mce`` workflow (ADR-0057).

    It makes servers Agents in an MCE's InfraEnv pool; herzi starts it too.
    The workflow owns the procedure and its checks; Wingman starts runs and
    reads them. Reads raise ``WorkflowsUnavailableError``.
    """

    async def runs(self) -> list[ListedRun]:
        """The newest add-server runs of the fleet, newest first."""
        ...

    async def run(self, workflow_id: str) -> AddServerRun | None:
        """One run's phase, server and error; ``None`` when the orchestrator has no such run."""
        ...

    async def start(self, request: AddServerRequest) -> AddServerStart:
        """Start one run per server. Never retried (ADR-0006): sent twice, it installs twice.

        Raises ``AddServerAlreadyRunningError`` for the orchestrator's 409,
        ``AddServerRefusedError`` for its 422, ``WorkflowsUnavailableError``
        when nothing was started, and ``AmbiguousStartError`` when it was
        sent but the answer was lost.
        """
        ...


class MceWorkflows(Protocol):
    """The orchestrator's ``create-upi-cluster`` and ``add-server-to-upi`` workflows (ADR-0082).

    The first builds a Customer MCE, the second joins servers to an MCE's or
    a seed's own cluster, a run each. The workflows own their procedures and checks;
    Wingman starts runs and reads them. A start is never retried (ADR-0006).
    Reads raise ``WorkflowsUnavailableError``.
    """

    async def runs(self, kind: RunKind) -> list[ListedRun]:
        """The newest runs of one of the two workflows, newest first."""
        ...

    async def run(self, workflow_id: str) -> MceRun | None:
        """The newest run of this id; ``None`` when the orchestrator has no such run."""
        ...

    async def create(self, request: CreateMceRequest) -> str:
        """Start building an MCE; its run's id.

        Raises ``MceWorkflowAlreadyRunningError`` for the orchestrator's 409,
        ``MceWorkflowRefusedError`` for its 422, ``WorkflowsUnavailableError``
        when nothing was started (among them an orchestrator without these
        workflows), and ``AmbiguousStartError`` when it was sent but the
        answer was lost.
        """
        ...

    async def add_nodes(self, request: AddNodesRequest) -> AddServerStart:
        """Start one run per server; what became of each. Raises as ``create``.

        A server already joining is the 409 when it is the only one named,
        else ``already_running`` in the answer.
        """
        ...


class UpgradeWorkflow(Protocol):
    """The orchestrator's ``upgrade-cluster`` workflow (ADR-0055).

    The workflow plans, checks and commits; Wingman starts a run, reads it
    and passes on a person's decisions, which the run's validators judge.
    ``cluster`` is the cluster file's stem. Nothing is retried (ADR-0006).
    Reads raise ``WorkflowsUnavailableError``.
    """

    async def targets(self, cluster: str) -> UpgradeTargets:
        """What the cluster can be upgraded to; an empty list is an answer.

        Raises ``ResourceNotFoundError`` when the workflow's day1 has no such
        file and ``UpgradeTargetsRefusedError`` when it cannot use it.
        """
        ...

    async def start(self, request: UpgradeRequest) -> UpgradeRun:
        """Start an upgrade; the run then plans, checks and waits for approval.

        Raises ``UpgradeAlreadyRunningError`` while a run is open,
        ``UpgradeRefusedError`` for a body the orchestrator refuses,
        ``WorkflowsUnavailableError`` when nothing was started, and
        ``AmbiguousStartError`` when it was sent but the answer was lost.
        """
        ...

    async def run(self, workflow_id: str) -> UpgradeRun | None:
        """The run as the orchestrator reports it; ``None`` when it has none."""
        ...

    async def runs(self) -> list[ListedRun]:
        """The fleet's newest upgrade runs, newest first: status and times only."""
        ...

    async def decide(
        self,
        workflow_id: str,
        decision: UpgradeDecision,
        *,
        by: str,
        reason: str | None = None,
        nodepool: str | None = None,
    ) -> None:
        """Send one decision; the run's validator judges it.

        Raises ``UpgradeDecisionRefusedError`` when the run refuses it,
        ``ResourceNotFoundError`` for no running run, ``AmbiguousDecisionError``
        when the answer was lost and ``WorkflowsUnavailableError`` when it was
        not sent.
        """
        ...

    async def decide_action(
        self, workflow_id: str, action_id: str, *, approve: bool, by: str
    ) -> None:
        """Approve or reject one of the upgrade agent's proposals; raises as ``decide``."""
        ...


class ScaleWorkflow(Protocol):
    """The orchestrator's ``update-nodepool`` workflow (ADR-0062).

    The workflow plans the replicas, commits them to day1 ``main``, syncs the
    cluster's Argo CD Application and checks the NodePools; Wingman starts a
    run and reads it. A start is never retried (ADR-0006). Reads raise
    ``WorkflowsUnavailableError``.
    """

    async def start(self, request: ScaleRequest) -> ScaleRun:
        """Start one run for ``request.cluster``.

        Raises ``ScaleAlreadyRunningError`` for the orchestrator's 409 (a run
        of the cluster, or an upgrade-cluster run of it, is running),
        ``ScaleRefusedError`` for its 422, ``WorkflowsUnavailableError`` when
        nothing was started (among them an orchestrator that has no
        update-nodepool deployed yet), and ``AmbiguousStartError`` when it was
        sent but the answer was lost.
        """
        ...

    async def run(self, workflow_id: str) -> ScaleRun | None:
        """The run, with its child's phase while the child runs; ``None`` when there is none."""
        ...
