"""HttpMceWorkflows: create-upi-cluster and add-server-to-upi, over httpx (ADR-0082).

The first builds a Customer MCE on vSphere, the second joins servers to an
MCE's or a seed's own cluster, a run each. Day1 starts runs and reads them:

- ``POST /workflows/upi-lifecycle/create-upi-cluster`` with ``{"cluster",
  "site", "kind": "mce", "mce_values"?, "requested_by"}`` (the body forbids
  other fields; its ``install_config`` is never sent: the sizes are the site
  profile's);
- ``POST /workflows/upi-lifecycle/add-server-to-upi?cluster=&root_device=
  &bond_mode=&requested_by=`` with no body, and either ``server_names=`` once
  per server or ``flavor=&count=`` (``&zone=``) for a pick of that server
  type. Orchestrators before v0.1.130 took one ``server_name`` and refuse
  both (422);
- a create, or a node named alone, answers ``202 {"workflow_id", "run_id"}``,
  and 409 while a run of the same MCE, or of the same server on it, is going;
  several nodes, or a pick, answer ``202`` per run as add-server-to-mce does
  (``add_server_parse.started``). Both answer 422 for a request they refuse.
  Everything they judge later is a FAILED run, never a 4xx here;
- ``GET /workflows/runs?workflow_type=<class>`` lists one workflow's newest
  runs; ``GET /workflows/runs/{id}`` is one run, its phase, cluster, server,
  ``requested_by`` and ``merge_request_url`` in ``progress`` while it runs and
  in ``result`` once it has one.

An orchestrator without these workflows has no such route
(``orchestrator.no_route``): ``WorkflowsUnavailableError`` saying so, nothing
started. A start is never retried (ADR-0006); ``orchestrator.py`` has what
each other answer means.
"""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from typing import Final

import httpx

from wingman_core.observability.metrics import Dependency, WingmanMetrics
from wingman_day1.domain.add_server import AddServerStart, ListedRun
from wingman_day1.domain.errors import (
    MceWorkflowAlreadyRunningError,
    MceWorkflowRefusedError,
    WorkflowsUnavailableError,
)
from wingman_day1.domain.mce_workflows import (
    AddNodesRequest,
    CreateMceRequest,
    MceRun,
    RunKind,
    ServerPick,
)
from wingman_day1.domain.servers import run_status
from wingman_day1.infrastructure.http import JSON, json_client
from wingman_day1.infrastructure.observed import Observer, Timer, WorkflowsOperation
from wingman_day1.infrastructure.workflows.add_server_parse import started
from wingman_day1.infrastructure.workflows.orchestrator import (
    Start,
    detail,
    get_run,
    list_runs,
    no_route,
    parsed,
    post_start,
    problems,
    start_refused,
    started_id,
    started_runs,
)
from wingman_day1.infrastructure.workflows.parse import error_text, listed_runs, mapping, text

CREATE_PATH: Final = "/workflows/upi-lifecycle/create-upi-cluster"
ADD_NODE_PATH: Final = "/workflows/upi-lifecycle/add-server-to-upi"
WORKFLOW_TYPES: Final[Mapping[RunKind, str]] = {
    RunKind.CREATE: "CreateUpiClusterWorkflow",
    RunKind.ADD_NODE: "AddServerToUpiWorkflow",
}
"""The Temporal class names the run list filters on."""
LOOK_FIRST: Final = "Look at its run before starting it again."
LOOK_AT_NODES: Final = "Look at the MCE's nodes and their runs before asking again."

type Params = Mapping[str, str | Sequence[str]]


class HttpMceWorkflows:
    """``MceWorkflows`` over the orchestrator's REST API."""

    def __init__(
        self,
        *,
        base_url: str,
        verify: bool | str = True,
        timeout_seconds: float = 10.0,
        metrics: WingmanMetrics | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timer: Timer = time.perf_counter,
    ) -> None:
        """Call the orchestrator at ``base_url``; ``verify`` is ``True``/``False`` or a CA path."""
        self._observer = Observer(Dependency.WORKFLOWS, metrics, timer=timer)
        self._client = json_client(
            base_url=base_url, verify=verify, timeout_seconds=timeout_seconds, transport=transport
        )

    async def aclose(self) -> None:
        """Close the HTTP client."""
        await self._client.aclose()

    async def runs(self, kind: RunKind) -> list[ListedRun]:
        """See MceWorkflows.runs."""
        return await self._observer.call(WorkflowsOperation.LIST_RUNS, self._runs(kind))

    async def run(self, workflow_id: str) -> MceRun | None:
        """See MceWorkflows.run."""
        return await self._observer.call(WorkflowsOperation.GET_RUN, self._run(workflow_id))

    async def create(self, request: CreateMceRequest) -> str:
        """See MceWorkflows.create."""
        start = Start("create", f"MCE {request.name}", LOOK_FIRST)
        call = self._create(start, create_body(request))
        return await self._observer.call(WorkflowsOperation.START_CREATE_UPI_CLUSTER, call)

    async def add_nodes(self, request: AddNodesRequest) -> AddServerStart:
        """See MceWorkflows.add_nodes."""
        start = Start("install", f"{request.what} on {request.mce}", LOOK_AT_NODES)
        call = self._add_nodes(start, add_node_params(request))
        return await self._observer.call(WorkflowsOperation.START_ADD_SERVER_TO_UPI, call)

    async def _create(self, start: Start, body: JSON) -> str:
        return started_id(await self._start(CREATE_PATH, start, json=body), start)

    async def _add_nodes(self, start: Start, params: Params) -> AddServerStart:
        response = await self._start(ADD_NODE_PATH, start, params=params)
        return started_runs(response, start, started)

    async def _runs(self, kind: RunKind) -> list[ListedRun]:
        workflow_type = WORKFLOW_TYPES[kind]
        response = await list_runs(self._client, workflow_type, what=f"listing {workflow_type}")
        malformed = "the orchestrator returned a malformed run list"
        return parsed(response, listed_runs, malformed=malformed)

    async def _run(self, workflow_id: str) -> MceRun | None:
        response = await get_run(self._client, workflow_id)
        if response is None:
            return None
        malformed = f"the orchestrator returned a malformed run {workflow_id}"
        return parsed(response, mce_run, malformed=malformed)

    async def _start(
        self,
        path: str,
        start: Start,
        *,
        json: JSON = None,
        params: Params | None = None,
    ) -> httpx.Response:
        """The 202 of one start, sent once; any other answer raises."""
        response = await post_start(self._client, path, start, json=json, params=params)
        status = response.status_code
        if status == 202:
            return response
        if no_route(response):
            raise WorkflowsUnavailableError(
                f"this orchestrator has no {path.rsplit('/', 1)[1]} workflow yet (no POST {path}): "
                f"nothing was started for {start.name}"
            )
        if status == 409:
            raise MceWorkflowAlreadyRunningError(
                f"{start.subject} is already running{detail(response)}"
            )
        if status == 422:
            raise MceWorkflowRefusedError(
                f"the orchestrator refused {start.subject}; nothing was started",
                problems(response),
            )
        raise start_refused(response, start)


def create_body(request: CreateMceRequest) -> dict[str, JSON]:
    """The create's JSON: these fields and no other; ``mce_values`` only when given."""
    body: dict[str, JSON] = {
        "cluster": request.name,
        "site": request.site,
        "kind": "mce",
        "requested_by": request.requested_by,
    }
    if request.values is not None:
        body["mce_values"] = request.values
    return body


def add_node_params(request: AddNodesRequest) -> dict[str, str | list[str]]:
    """The nodes' query parameters; only ``server_names`` may repeat, once per server.

    A pick always sends its ``count``, so its answer is per run.
    """
    params: dict[str, str | list[str]] = {"cluster": request.mce}
    if isinstance(request.servers, ServerPick):
        params |= {"flavor": request.servers.server_type, "count": str(request.servers.count)}
        if request.servers.zone is not None:
            params["zone"] = request.servers.zone
    else:
        params["server_names"] = list(request.servers)
    return params | {
        "root_device": request.root_device,
        "bond_mode": request.bond_mode.value,
        "requested_by": request.requested_by,
    }


def mce_run(raw: JSON) -> MceRun:
    """``GET /workflows/runs/{id}`` of either workflow; malformed raises Type/Key/ValueError."""
    if not isinstance(raw, dict):
        raise TypeError("the run is not an object")
    workflow_id, status = text(raw, "workflow_id"), text(raw, "status")
    if workflow_id is None or status is None:
        raise ValueError("the run has no workflow_id or status")
    progress, result = mapping(raw.get("progress")), mapping(raw.get("result"))

    def said(key: str) -> str | None:
        return text(progress, key) or text(result, key)

    return MceRun(
        workflow_id=workflow_id,
        status=run_status(status),
        phase=text(progress, "phase"),
        error=error_text(raw),
        mce=said("cluster"),
        server_name=said("server_name"),
        requested_by=said("requested_by"),
        merge_request_url=said("merge_request_url"),
    )
