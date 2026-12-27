"""Create a Customer MCE, add a node to an MCE or a seed, and show both workflows' runs (ADR-0082).

Both are the platform's workflows (``create-upi-cluster`` and
``add-server-to-upi``): Wingman starts a run and shows how it is going, and
writes no site or MCE folder itself. Day1 refuses, before anything is sent,
only what it can see is wrong: a new MCE's name (``domain/new_mce.py``) that
is off the convention or taken at any site, values that are not one YAML
mapping, an MCE that is no day1 folder, a server the workflow would not take
(``domain/mce_nodes.py``) or a disk it does not accept. Everything else is
the workflow's to judge.

A start is never retried (ADR-0006), is refused by a change freeze
(``frozen_workflows.py``) and is logged with who asked; an MCE's values are
never logged. The runs of both workflows are read together or not at all: one
that cannot be read fails the read, never looks like "no runs". With both
settings off the orchestrator is not asked.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final

from wingman_core.domain.users import User
from wingman_day1.application.inventory import Availability
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.domain.add_server import ListedRun
from wingman_day1.domain.errors import (
    AlreadyInUseError,
    AmbiguousStartError,
    InvalidInputError,
    ResourceNotFoundError,
    WorkflowsNotConfiguredError,
)
from wingman_day1.domain.mce_nodes import (
    NodeCandidate,
    Sites,
    find_node_server,
    node_candidates,
)
from wingman_day1.domain.mce_workflows import (
    AddNodeRequest,
    BondMode,
    CreateMceRequest,
    MceRun,
    MceRunTarget,
    RunKind,
    requested_by,
    root_device_problems,
    run_target,
)
from wingman_day1.domain.new_mce import mce_values_problems, new_mce_problems
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.workflows import MceWorkflows

logger = logging.getLogger(__name__)

CREATE_OFF: Final = "Creating MCEs is off on this Wingman (DAY1_CREATE_MCES=false)."
ADD_NODE_OFF: Final = "Adding nodes to an MCE is off on this Wingman (DAY1_ADD_MCE_NODES=false)."
NO_ORCHESTRATOR: Final = (
    "The workflows orchestrator is not configured (WORKFLOWS_API_URL): it creates MCEs and "
    "adds their nodes."
)
NO_SERVER_SCAN: Final = "server-scan is not configured (SERVER_SCAN_URL): it lists the servers."
SHOWN_RUNS: Final = 50
"""The newest runs shown, both workflows together."""
READ_RUNS: Final = 20
"""The newest runs read one by one for their phase, error, merge request and who asked."""


@dataclass(frozen=True, slots=True)
class ShownMceRun:
    """One run: the list's entry, what its id says, and its own read when made."""

    kind: RunKind
    listed: ListedRun
    target: MceRunTarget | None
    detail: MceRun

    @property
    def mce(self) -> str | None:
        """The run's cluster: its own word, else its id's."""
        return self.detail.mce or (self.target.mce if self.target is not None else None)

    @property
    def server_name(self) -> str | None:
        """A node run's server: its own word, else its id's (lowercased)."""
        named = self.target.server_name if self.target is not None else None
        return self.detail.server_name or named


@dataclass(frozen=True, slots=True)
class MceRunBoard:
    """What this deployment offers, and the newest runs."""

    create: Availability
    add_node: Availability
    runs: tuple[ShownMceRun, ...]


@dataclass(frozen=True, slots=True)
class MceNodeServers:
    """The free servers a node of ``mce`` may be made of."""

    mce: str
    site: str
    servers: tuple[NodeCandidate, ...]


class MceWorkflowService:
    """Start create-upi-cluster and add-server-to-upi, and read their runs."""

    def __init__(
        self,
        sites: SiteCatalog,
        inventory: ServerInventory | None,
        workflows: MceWorkflows | None,
        *,
        create_mces: bool,
        add_nodes: bool,
    ) -> None:
        """``workflows`` is the orchestrator and ``inventory`` server-scan (``None``: none here).

        ``create_mces`` and ``add_nodes`` are the deployment's two settings.
        """
        self._sites = sites
        self._inventory = inventory
        self._workflows = workflows
        self._create_mces = create_mces
        self._add_nodes = add_nodes

    @property
    def create_availability(self) -> Availability:
        """Whether an MCE can be created here, and why not."""
        if self._workflows is None:
            return Availability(False, NO_ORCHESTRATOR)
        return Availability(True) if self._create_mces else Availability(False, CREATE_OFF)

    @property
    def add_node_availability(self) -> Availability:
        """Whether a node can be added here, and why not."""
        if self._workflows is None:
            return Availability(False, NO_ORCHESTRATOR)
        if not self._add_nodes:
            return Availability(False, ADD_NODE_OFF)
        if self._inventory is None:
            return Availability(False, NO_SERVER_SCAN)
        return Availability(True)

    async def board(self) -> MceRunBoard:
        """What is offered here and both workflows' newest runs, together or not at all."""
        create, add_node = self.create_availability, self.add_node_availability
        if self._workflows is None or not (create.available or add_node.available):
            return MceRunBoard(create, add_node, ())
        return MceRunBoard(create, add_node, await self._runs(self._workflows))

    async def _runs(self, workflows: MceWorkflows) -> tuple[ShownMceRun, ...]:
        """The newest runs; the newest few read by id.

        An id is one MCE's, or one server's on it, so several runs may share
        it, and a read by id answers for the newest of them: only that one
        gets the read.
        """
        lists = await asyncio.gather(*(workflows.runs(kind) for kind in RunKind))
        found = [(kind, run) for kind, runs in zip(RunKind, lists, strict=True) for run in runs]
        listed = sorted(found, key=lambda entry: _started(entry[1]), reverse=True)[:SHOWN_RUNS]
        newest = list(dict.fromkeys(run.workflow_id for _, run in listed))[:READ_RUNS]
        details = await asyncio.gather(*(workflows.run(workflow_id) for workflow_id in newest))
        read: dict[str, MceRun | None] = dict(zip(newest, details, strict=True))
        return tuple(
            ShownMceRun(
                kind,
                run,
                run_target(run.workflow_id),
                read.pop(run.workflow_id, None) or MceRun(run.workflow_id, run.status),
            )
            for kind, run in listed
        )

    async def create(self, site: str, name: str, *, values: str | None, user: User) -> str:
        """Start building the MCE ``name`` at ``site``; its run's id. Never retried (ADR-0006).

        ``values`` is its day1 ``values.yaml`` as typed; blank is none.
        """
        workflows = self._on(self.create_availability)
        tree = await self._sites.tree()
        if site not in tree.sites:
            raise ResourceNotFoundError(f"site {site!r} does not exist in the day1 repo")
        problems = new_mce_problems(name, site=site, prefix=self._sites.site_prefix)
        typed = values if values is not None and values.strip() else None
        if typed is not None:
            problems += mce_values_problems(typed)
        if problems:
            raise InvalidInputError(f"the MCE cannot be created at {site}", problems)
        if (at := next((s for s, m in tree.mces if m == name), None)) is not None:
            raise AlreadyInUseError(f"MCE {name!r} already exists, at {at}")
        request = CreateMceRequest(name, site, typed, requested_by(user.username))
        event = {"user": user.username, "site": site, "mce": name}
        try:
            workflow_id = await workflows.create(request)
        except AmbiguousStartError:
            _log_unconfirmed("mce_create_unconfirmed", "MCE create", event)
            raise
        _log_started("mce_create_started", "MCE create", {**event, "workflow_id": workflow_id})
        return workflow_id

    async def candidates(self, mce: str) -> MceNodeServers:
        """The free servers of ``mce``'s site, the ones offered as its node first."""
        self._on(self.add_node_availability)
        site, sites = await self._site_of(mce)
        rows = await self._server_scan().rows()
        return MceNodeServers(mce, site, tuple(node_candidates(rows, site=site, sites=sites)))

    async def add_node(
        self, mce: str, server_name: str, *, root_device: str, bond_mode: BondMode, user: User
    ) -> str:
        """Start joining ``server_name`` to ``mce``'s own cluster; its run's id. Never retried."""
        workflows = self._on(self.add_node_availability)
        site, sites = await self._site_of(mce)
        problems = root_device_problems(root_device)
        rows = await self._server_scan().rows()
        server, reason = find_node_server(rows, server_name, site=site, sites=sites)
        if reason is not None:
            problems.append(f"{server_name}: {reason}")
        if problems or server is None:
            raise InvalidInputError(f"the server cannot be added to {mce}", problems)
        asked = requested_by(user.username)
        request = AddNodeRequest(mce, server.name, root_device, bond_mode, asked)
        event = {
            "user": user.username,
            "mce": mce,
            "server_name": server.name,
            "root_device": root_device,
            "bond_mode": bond_mode.value,
        }
        try:
            workflow_id = await workflows.add_node(request)
        except AmbiguousStartError:
            _log_unconfirmed("mce_node_add_unconfirmed", "MCE node add", event)
            raise
        _log_started("mce_node_add_started", "MCE node add", {**event, "workflow_id": workflow_id})
        return workflow_id

    def _on(self, availability: Availability) -> MceWorkflows:
        """The orchestrator, or the 501 that says why this deployment does without."""
        if self._workflows is None or not availability.available:
            raise WorkflowsNotConfiguredError(availability.detail or NO_ORCHESTRATOR)
        return self._workflows

    def _server_scan(self) -> ServerInventory:
        if self._inventory is None:
            raise WorkflowsNotConfiguredError(NO_SERVER_SCAN)
        return self._inventory

    async def _site_of(self, mce: str) -> tuple[str, Sites]:
        """The site of ``mce``'s folder, and every site a server's name may give."""
        tree = await self._sites.tree()
        site = next((s for s, m in tree.mces if m == mce), None)
        if site is None:
            raise ResourceNotFoundError(f"MCE {mce!r} does not exist in the day1 repo")
        return site, Sites(tuple(tree.sites), self._sites.site_prefix)


def _started(run: ListedRun) -> float:
    """When a run started, for the order; one with no time sorts last."""
    return run.started_at.timestamp() if run.started_at is not None else 0.0


def _log_started(event: str, what: str, fields: Mapping[str, str]) -> None:
    logger.info("%s started: %s", what, _text(fields), extra={"event": event, **fields})


def _log_unconfirmed(event: str, what: str, fields: Mapping[str, str]) -> None:
    logger.warning(
        "%s start unconfirmed: %s", what, _text(fields), extra={"event": event, **fields}
    )


def _text(fields: Mapping[str, str]) -> str:
    return " ".join(f"{key}={value}" for key, value in fields.items())
