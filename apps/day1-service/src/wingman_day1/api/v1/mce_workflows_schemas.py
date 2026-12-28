"""The bodies of MCE creates and their nodes (ADR-0082)."""

from __future__ import annotations

from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from wingman_day1.api.v1.inventory_schemas import AvailabilityOut
from wingman_day1.application.mce_own_nodes import NodesSource, OwnNodes
from wingman_day1.application.mce_workflows import MceNodeServers, MceRunBoard, ShownMceRun
from wingman_day1.application.sites import MceValues
from wingman_day1.domain.add_server import MAX_SERVERS
from wingman_day1.domain.mce_nodes import NodeCandidate
from wingman_day1.domain.mce_own_nodes import NodeRole, NodeState, OwnNode
from wingman_day1.domain.mce_workflows import BondMode, RunKind, ServerPick


class MceRunOut(BaseModel):
    """One run of either workflow; what the run has not said is ``null``."""

    workflow_id: str
    kind: RunKind
    mce: str | None
    server_name: str | None
    """``null`` for a create, and for a pick until the workflow has a server."""
    pool: str | None
    """What a pick picks from (``r760-mtl-az1``); ``null`` for any other run."""
    status: str
    phase: str | None
    error: str | None
    requested_by: str | None
    merge_request_url: str | None
    """A create's day1 merge request: a person merges it in GitLab."""
    started_at: str | None
    closed_at: str | None

    @classmethod
    def of(cls, shown: ShownMceRun) -> MceRunOut:
        """From the use case: the run's own read where made, else the list's entry."""
        listed, detail = shown.listed, shown.detail
        return cls(
            workflow_id=listed.workflow_id,
            kind=shown.kind,
            mce=shown.mce,
            server_name=shown.server_name,
            pool=shown.pool,
            status=detail.status,
            phase=detail.phase,
            error=detail.error,
            requested_by=detail.requested_by,
            merge_request_url=detail.merge_request_url,
            started_at=listed.started_at.isoformat() if listed.started_at else None,
            closed_at=listed.closed_at.isoformat() if listed.closed_at else None,
        )


class MceValuesOut(BaseModel):
    """What one Customer MCE's ``values.yaml`` sets, for a new MCE to start from."""

    site: str
    mce: str
    values: dict[str, object]
    problem: str | None
    """Why the file could not be used; ``values`` is then empty, not what the MCE has."""

    @classmethod
    def of(cls, file: MceValues) -> MceValuesOut:
        """From the catalog's read."""
        return cls(site=file.site, mce=file.mce, values=dict(file.values), problem=file.problem)


class MceRunsOut(BaseModel):
    """``GET /mce-runs``: what this deployment offers, and both workflows' newest runs."""

    create: AvailabilityOut
    add_node: AvailabilityOut
    runs: list[MceRunOut]

    @classmethod
    def of(cls, board: MceRunBoard) -> MceRunsOut:
        """From the use case."""
        return cls(
            create=AvailabilityOut.of(board.create),
            add_node=AvailabilityOut.of(board.add_node),
            runs=[MceRunOut.of(run) for run in board.runs],
        )


class CreateMceIn(BaseModel):
    """``POST /sites/{site}/mces``: the new MCE's name and, when typed, its ``values.yaml``."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=63)
    values: str | None = None


class NodeCandidateOut(BaseModel):
    """A free server, and why it is not offered as a node (``reason`` ``null``: it is)."""

    name: str
    vendor: str | None
    model: str | None
    health: str
    reachable: bool
    site: str | None
    """The site its conventional name gives; ``null`` for a name off the convention."""
    server_type: str | None
    """The type a pick takes it by; ``null``: it can only be named."""
    zone: str | None
    """server-scan's zone for it; without one only a pick from any zone takes it."""
    reason: str | None

    @classmethod
    def of(cls, candidate: NodeCandidate) -> NodeCandidateOut:
        """From the domain."""
        row = candidate.row
        return cls(
            name=row.name,
            vendor=row.vendor,
            model=row.model,
            health=row.health,
            reachable=row.reachable,
            site=candidate.site,
            server_type=candidate.server_type,
            zone=row.zone,
            reason=candidate.reason,
        )


class NodeCandidatesOut(BaseModel):
    """``GET /mces/{mce}/node-candidates``: the free servers of the MCE's site."""

    mce: str
    site: str
    servers: list[NodeCandidateOut]

    @classmethod
    def of(cls, found: MceNodeServers) -> NodeCandidatesOut:
        """From the use case."""
        servers = [NodeCandidateOut.of(candidate) for candidate in found.servers]
        return cls(mce=found.mce, site=found.site, servers=servers)


class OwnNodeOut(BaseModel):
    """One node of the MCE itself; what its source does not say is ``null``."""

    name: str
    role: NodeRole
    state: NodeState | None
    pods: int | None
    allocatable_pods: int | None

    @classmethod
    def of(cls, node: OwnNode) -> OwnNodeOut:
        """From the domain."""
        return cls(
            name=node.name,
            role=node.role,
            state=node.state,
            pods=node.pods,
            allocatable_pods=node.allocatable_pods,
        )


class OwnNodesOut(BaseModel):
    """``GET /mces/{mce}/nodes``: the MCE's own nodes, and where they come from."""

    mce: str
    source: NodesSource | None
    """``server-scan`` has only the physical workers; ``null``: the nodes are unknown."""
    detail: str | None
    """Why the MCE, or its pods, could not be read; ``null`` when all of it was."""
    nodes: list[OwnNodeOut]

    @classmethod
    def of(cls, found: OwnNodes) -> OwnNodesOut:
        """From the use case."""
        nodes = [OwnNodeOut.of(node) for node in found.nodes]
        return cls(mce=found.mce, source=found.source, detail=found.detail, nodes=nodes)


class AddNodesIn(BaseModel):
    """``POST /mces/{mce}/nodes``: the servers, the disk to install on, and their bond.

    Either ``server_names``, or a pick: ``count`` free servers (one when not
    said) of a ``server_type``, in a ``zone`` or in any.
    """

    model_config = ConfigDict(extra="forbid")

    server_names: list[str] | None = Field(default=None, min_length=1, max_length=MAX_SERVERS)
    server_type: str | None = Field(default=None, min_length=1, max_length=32)
    zone: str | None = Field(default=None, min_length=1, max_length=32)
    count: int | None = Field(default=None, ge=1, le=MAX_SERVERS)
    root_device: str = Field(min_length=1, max_length=255)
    """``/dev/<name>`` or ``/dev/disk/by-path/<ID_PATH>``, the same on every server of the
    request. No default: a wrong disk is wiped."""
    bond_mode: BondMode = BondMode.LACP

    @model_validator(mode="after")
    def _names_or_a_pick(self) -> Self:
        if (self.server_names is None) == (self.server_type is None):
            raise ValueError("give either server_names or server_type")
        if self.server_names is not None:
            if self.zone is not None or self.count is not None:
                raise ValueError("zone and count go with server_type, not server_names")
            if not all(0 < len(name.strip()) <= 253 for name in self.server_names):
                raise ValueError("a server name is empty or longer than 253 characters")
        return self

    @property
    def servers(self) -> tuple[str, ...] | ServerPick:
        """The servers named, or the pick."""
        if self.server_type is not None:
            return ServerPick(self.server_type, self.zone, self.count or 1)
        return tuple(self.server_names or ())


class MceStartedOut(BaseModel):
    """A create's ``202``: the run's id, as ``GET /mce-runs`` lists it."""

    workflow_id: str
