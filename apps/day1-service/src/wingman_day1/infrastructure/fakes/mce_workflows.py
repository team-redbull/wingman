"""FakeMceWorkflows: create-upi-cluster and add-server-to-upi in memory (ADR-0082).

Tests seed and drive it directly; ``DAY1_FAKE_FLEET=true`` (development only)
runs the demo on it. It raises the same domain errors as the real adapter.

A run walks a few sample phases on the injected clock. A create ends waiting
at ``awaiting-merge`` with a merge request, as the real one waits for a
person: nothing here merges it, and nothing is written to the day1 repo. A
node run takes its server in the fake server-scan at its second phase, as the
workflow takes server-scan's lock, and fails as the workflow fails when the
server is no longer one it takes; done, the server is ``INSTALLED`` in the
MCE's own cluster, so it leaves every free list, and is a node of the fake
hub. A pick's run finds its server only then, the first free one of its type
and zone at the MCE's site, and fails when there is none. The phases are a
sample for the demo, nothing more: day1 passes the real workflows' through.
"""

from __future__ import annotations

import dataclasses
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final

from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.domain.add_server import MAX_SLOT, AddServerStart, ListedRun, StartedRun
from wingman_day1.domain.errors import (
    Day1Error,
    MceWorkflowAlreadyRunningError,
    WorkflowsUnavailableError,
)
from wingman_day1.domain.inventory import INSTALLED_STATE
from wingman_day1.domain.mce_nodes import node_refusal, server_type
from wingman_day1.domain.mce_workflows import (
    AddNodesRequest,
    CreateMceRequest,
    MceRun,
    RunKind,
    ServerPick,
    add_node_run_id,
    create_run_id,
    pick_run_id,
)
from wingman_day1.domain.servers import ServerRow
from wingman_day1.infrastructure.fakes.provision import MERGE_REQUESTS
from wingman_day1.integrations.server_scan.infrastructure.fake import FakeServerInventory

CREATE_PHASES: Final = (
    "checking-day1",
    "allocating-segment",
    "installing",
    "opening-merge-request",
    "awaiting-merge",
)
NODE_PHASES: Final = ("checking-cluster", "allocating-server", "booting", "joining")
"""A few of the real workflows' steps, for the demo only."""
TAKE_STEP: Final = 1
"""The phase at which a node run takes its server."""
PHASE_SECONDS: Final = 6.0
HOLDER: Final = "add-server-to-upi"
LOCK: Final = timedelta(hours=2)


@dataclass(slots=True)
class _Run:
    kind: RunKind
    workflow_id: str
    mce: str
    requested_by: str
    started: datetime
    phase: str
    server: str | None = None
    pick: ServerPick | None = None
    number: int = 0
    status: str = "running"
    error: str | None = None
    closed: datetime | None = None
    taken: bool = False
    """Whether a node run has taken its server (server-scan's lock)."""

    @property
    def opened(self) -> bool:
        """Whether a create has opened its merge request."""
        return self.kind is RunKind.CREATE and self.phase in CREATE_PHASES[-2:]


class FakeMceWorkflows:
    """``MceWorkflows`` whose creates wait for their merge and whose nodes take a server."""

    def __init__(
        self,
        inventory: FakeServerInventory | None = None,
        *,
        clock: Clock = system_clock,
        phase_seconds: float = PHASE_SECONDS,
        unavailable: bool = False,
        joined: Callable[[str, str], None] | None = None,
    ) -> None:
        """Take servers in ``inventory``; ``unavailable`` fails every call, as if it were down.

        ``joined`` is told the MCE and the server once a node has joined (the fake hub).
        """
        self._inventory = inventory or FakeServerInventory()
        self._clock = clock
        self._step = timedelta(seconds=phase_seconds)
        self._runs: list[_Run] = []
        self._joined = joined
        self.unavailable = unavailable
        self.fail_start: Day1Error | None = None
        """When set, either start raises it (an ambiguous or refused start, for tests)."""
        self.creates: list[CreateMceRequest] = []
        self.nodes: list[AddNodesRequest] = []
        self._inventory.before_read(self._advance)

    async def runs(self, kind: RunKind) -> list[ListedRun]:
        """See MceWorkflows.runs."""
        self._check()
        return [
            ListedRun(r.workflow_id, r.status, started_at=r.started, closed_at=r.closed)
            for r in reversed(self._runs)
            if r.kind is kind
        ]

    async def run(self, workflow_id: str) -> MceRun | None:
        """See MceWorkflows.run."""
        self._check()
        run = next((r for r in reversed(self._runs) if r.workflow_id == workflow_id), None)
        if run is None:
            return None
        return MceRun(
            run.workflow_id,
            run.status,
            phase=run.phase,
            error=run.error,
            mce=run.mce,
            server_name=run.server,
            requested_by=run.requested_by,
            merge_request_url=f"{MERGE_REQUESTS}/{run.number}" if run.opened else None,
        )

    async def create(self, request: CreateMceRequest) -> str:
        """See MceWorkflows.create."""
        self._check()
        self.creates.append(request)
        return self._start(
            _Run(
                RunKind.CREATE,
                create_run_id(request.name),
                request.name,
                request.requested_by,
                self._clock(),
                CREATE_PHASES[0],
                number=200 + len(self.creates),
            )
        )

    async def add_nodes(self, request: AddNodesRequest) -> AddServerStart:
        """See MceWorkflows.add_nodes."""
        self._check()
        self.nodes.append(request)
        if isinstance(request.servers, ServerPick):
            runs = self._picked(request, request.servers)
        elif len(request.servers) == 1:
            self._start(self._node(request, request.servers[0]))
            return AddServerStart(1, 0, 0, (_answer(self._runs[-1], None),))
        else:
            runs = [self._named(request, name) for name in request.servers]
        begun = sum(1 for run in runs if run.status == "started")
        return AddServerStart(begun, len(runs) - begun, 0, tuple(runs))

    def _node(self, request: AddNodesRequest, server: str) -> _Run:
        return _Run(
            RunKind.ADD_NODE,
            add_node_run_id(request.mce, server),
            request.mce,
            request.requested_by,
            self._clock(),
            NODE_PHASES[0],
            server=server,
        )

    def _named(self, request: AddNodesRequest, server: str) -> StartedRun:
        run = self._node(request, server)
        try:
            self._start(run)
        except MceWorkflowAlreadyRunningError:
            return StartedRun(run.workflow_id, "already_running", server_name=server)
        return _answer(run, None)

    def _picked(self, request: AddNodesRequest, pick: ServerPick) -> list[StartedRun]:
        """``count`` new runs, each in the first free slot, the busy ones stepped over."""
        found: list[StartedRun] = []
        for slot in range(1, MAX_SLOT + 1):
            if sum(1 for run in found if run.status == "started") == pick.count:
                break
            run = self._node(request, "")
            run.workflow_id = pick_run_id(request.mce, pick.pool, slot)
            run.server, run.pick = None, pick
            try:
                self._start(run)
            except MceWorkflowAlreadyRunningError:
                found.append(StartedRun(run.workflow_id, "already_running", slot=slot))
                continue
            found.append(_answer(run, slot))
        return found

    def _start(self, run: _Run) -> str:
        if self.fail_start is not None:
            raise self.fail_start
        if any(r.workflow_id == run.workflow_id and r.status == "running" for r in self._runs):
            raise MceWorkflowAlreadyRunningError(f"{run.workflow_id} is already running (fake)")
        self._runs.append(run)
        return run.workflow_id

    def _check(self) -> None:
        if self.unavailable:
            raise WorkflowsUnavailableError("the orchestrator is unreachable (fake)")
        self._advance()

    def _advance(self) -> None:
        now = self._clock()
        for run in self._runs:
            if run.status != "running":
                continue
            step = int((now - run.started) / self._step)
            if run.kind is RunKind.CREATE:
                run.phase = CREATE_PHASES[min(step, len(CREATE_PHASES) - 1)]
            else:
                self._walk_node(run, step)

    def _walk_node(self, run: _Run, step: int) -> None:
        if step >= TAKE_STEP and not run.taken and not self._take(run):
            return
        if step < len(NODE_PHASES):
            run.phase = NODE_PHASES[step]
            return
        run.status, run.phase = "completed", "completed"
        run.closed = run.started + len(NODE_PHASES) * self._step
        if self._joined is not None:
            self._joined(run.mce, run.server or "")
        row = self._inventory.by_name(run.server or "")
        if row is not None:
            self._inventory.replace(
                dataclasses.replace(
                    row,
                    state=INSTALLED_STATE,
                    cluster_name=run.mce,
                    reserved_by=None,
                    reserved_for_mce=None,
                    reserved_until=None,
                )
            )

    def _first(self, mce: str, pick: ServerPick) -> ServerRow | None:
        """The first free server a pick takes; the MCE's site is a word of its name."""
        words = mce.split("-")
        for row in self._inventory.snapshot():
            named = any(server_type(row.name, site) == pick.server_type for site in words)
            if named and pick.zone in (None, row.zone) and node_refusal(row) is None:
                return row
        return None

    def _take(self, run: _Run) -> bool:
        """Lock the run's server in server-scan; ``False``: the run failed on it."""
        at = run.started + TAKE_STEP * self._step
        if run.pick is not None:
            row = self._first(run.mce, run.pick)
            run.server = row.name if row is not None else None
            reason = f"no free server in {run.pick.pool}" if row is None else None
        else:
            row = self._inventory.by_name(run.server or "")
            refusal = "server-scan has no such server" if row is None else node_refusal(row)
            reason = f"{run.server}: {refusal}" if refusal is not None else None
        if row is None or reason is not None:
            run.status, run.phase, run.closed = "failed", NODE_PHASES[TAKE_STEP], at
            run.error = f"ServerNotAvailableError: {reason} (fake)"
            return False
        run.taken = True
        self._inventory.replace(
            dataclasses.replace(
                row, reserved_by=HOLDER, reserved_for_mce=run.mce, reserved_until=at + LOCK
            )
        )
        return True


def _answer(run: _Run, slot: int | None) -> StartedRun:
    return StartedRun(run.workflow_id, "started", server_name=run.server, slot=slot)
