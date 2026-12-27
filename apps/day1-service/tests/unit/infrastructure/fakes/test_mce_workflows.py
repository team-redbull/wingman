"""FakeMceWorkflows (ADR-0082): what the local demo shows."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from wingman_day1.domain.errors import MceWorkflowAlreadyRunningError, WorkflowsUnavailableError
from wingman_day1.domain.mce_workflows import AddNodeRequest, BondMode, CreateMceRequest, RunKind
from wingman_day1.domain.servers import ServerRow
from wingman_day1.infrastructure.fakes.mce_workflows import FakeMceWorkflows
from wingman_day1.integrations.server_scan.infrastructure.fake import FakeServerInventory

MCE = "ocp4-prod-mce-site1-d"
SERVER = "ocp-r760-mtl-site1-dlfake0801"
NODE = AddNodeRequest(MCE, SERVER, "/dev/sda", BondMode.LACP, "alice")


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


def setup(**fields: object) -> tuple[Clock, FakeServerInventory, FakeMceWorkflows]:
    clock = Clock()
    values: dict[str, object] = {"id": "srv_1", "name": SERVER, "state": "AVAILABLE",
                                 "health": "HEALTHY", "vendor": "dell"}  # fmt: skip
    row = ServerRow(**{**values, **fields})  # ty: ignore[invalid-argument-type]
    inventory = FakeServerInventory([row])
    return clock, inventory, FakeMceWorkflows(inventory, clock=clock, phase_seconds=10)


async def test_a_create_walks_to_awaiting_merge_and_stays_there() -> None:
    clock, _, workflows = setup()
    workflow_id = await workflows.create(CreateMceRequest(MCE, "site1", None, "alice"))
    seen = []
    for _ in range(8):
        run = await workflows.run(workflow_id)
        assert run is not None
        seen.append((run.status, run.phase, run.merge_request_url is not None))
        clock.advance(10)
    assert seen[0] == ("running", "checking-day1", False)
    assert seen[3] == ("running", "opening-merge-request", True)
    assert seen[4:] == [("running", "awaiting-merge", True)] * 4
    with pytest.raises(MceWorkflowAlreadyRunningError):
        await workflows.create(CreateMceRequest(MCE, "site1", None, "bob"))
    assert [r.workflow_id for r in await workflows.runs(RunKind.CREATE)] == [workflow_id]
    assert await workflows.runs(RunKind.ADD_NODE) == []


async def test_a_node_takes_its_server_and_leaves_it_installed_in_the_mces_cluster() -> None:
    clock, inventory, workflows = setup()
    workflow_id = await workflows.add_node(NODE)
    clock.advance(10)
    [taken] = await inventory.rows()
    assert (taken.reserved_by, taken.reserved_for_mce) == ("add-server-to-upi", MCE)
    clock.advance(30)
    [done] = await inventory.rows()
    assert (done.state, done.cluster_name, done.mce) == ("INSTALLED", MCE, None)
    assert done.reserved_by is None
    run = await workflows.run(workflow_id)
    assert run is not None
    assert (run.status, run.phase, run.requested_by) == ("completed", "completed", "alice")
    [listed] = await workflows.runs(RunKind.ADD_NODE)
    assert listed.closed_at == datetime(2026, 12, 27, 12, 0, 40, tzinfo=UTC)


async def test_a_node_whose_server_went_meanwhile_fails_at_its_allocation() -> None:
    clock, _, workflows = setup(maintenance=True)
    workflow_id = await workflows.add_node(NODE)
    clock.advance(60)
    run = await workflows.run(workflow_id)
    assert run is not None
    assert (run.status, run.phase) == ("failed", "allocating-server")
    assert run.error == f"ServerNotAvailableError: {SERVER}: in maintenance (fake)"


async def test_an_unreachable_orchestrator_answers_nothing() -> None:
    _, _, workflows = setup()
    workflows.unavailable = True
    with pytest.raises(WorkflowsUnavailableError):
        await workflows.runs(RunKind.CREATE)
