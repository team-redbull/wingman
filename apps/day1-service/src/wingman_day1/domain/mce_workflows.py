"""The platform's workflows that build a Customer MCE and join a server to one (ADR-0082).

``create-upi-cluster`` builds an MCE on vSphere, opens the day1 merge request
that adds its folder and waits for a person to merge it.
``add-server-to-upi`` joins one physical server to an MCE's or a seed's own
cluster as a Node: not Install servers (``add_server.py``), which makes
servers Agents for hosted clusters. Wingman starts runs and shows them; the
procedure, its phases and its checks are the workflows'.

Run ids are the orchestrator's (``shared/workflow_ids.py``):
``create-upi-cluster-<cluster>`` and
``add-server-to-upi-<cluster>_<server, lowercased>``. Neither name holds an
underscore, so the first one splits them. A cluster and a server each have
one id, reused by every run of theirs.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

CREATE_MCE_PREFIX: Final = "create-upi-cluster-"
ADD_NODE_PREFIX: Final = "add-server-to-upi-"
MAX_REQUESTED_BY: Final = 128
"""The longest ``requested_by`` either workflow takes."""
_ROOT_DEVICE: Final = re.compile(r"/dev/([A-Za-z0-9_-]+|disk/by-path/[A-Za-z0-9._:+-]+)")
"""The only forms the installer takes, as the workflow's own check."""


class RunKind(StrEnum):
    """Which of the two workflows a run is of."""

    CREATE = "create"
    ADD_NODE = "add_node"


class BondMode(StrEnum):
    """How the node's two network cards are bonded."""

    LACP = "802.3ad"
    ACTIVE_BACKUP = "active-backup"


@dataclass(frozen=True, slots=True)
class CreateMceRequest:
    """One create: the MCE ``name`` at ``site``, its ``values.yaml`` when given, who asked."""

    name: str
    site: str
    values: str | None
    requested_by: str


@dataclass(frozen=True, slots=True)
class AddNodeRequest:
    """One node: ``server_name`` joins ``mce``'s own cluster, installed on ``root_device``."""

    mce: str
    server_name: str
    root_device: str
    bond_mode: BondMode
    requested_by: str


@dataclass(frozen=True, slots=True)
class MceRunTarget:
    """What a run's id says: its cluster, and a node run's server (lowercased, as in the id)."""

    kind: RunKind
    mce: str
    server_name: str | None = None


@dataclass(frozen=True, slots=True)
class MceRun:
    """One run read on its own; every field but the first two is unknown until the run says it."""

    workflow_id: str
    status: str
    """The orchestrator's status, lowercase."""
    phase: str | None = None
    """The workflow's own word; Wingman keeps no list of them."""
    error: str | None = None
    mce: str | None = None
    server_name: str | None = None
    requested_by: str | None = None
    merge_request_url: str | None = None
    """A create's day1 merge request: a person merges it, then the run finishes."""


def create_run_id(mce: str) -> str:
    """The id of every create run of ``mce``."""
    return f"{CREATE_MCE_PREFIX}{mce}"


def add_node_run_id(mce: str, server_name: str) -> str:
    """The id of every run that joins ``server_name`` to ``mce``."""
    return f"{ADD_NODE_PREFIX}{mce}_{server_name.lower()}"


def run_target(workflow_id: str) -> MceRunTarget | None:
    """What a run's id says; ``None`` for an id of neither shape."""
    created = workflow_id.removeprefix(CREATE_MCE_PREFIX)
    if created != workflow_id:
        return MceRunTarget(RunKind.CREATE, created) if created else None
    joined = workflow_id.removeprefix(ADD_NODE_PREFIX)
    if joined == workflow_id:
        return None
    mce, _, server = joined.partition("_")
    return MceRunTarget(RunKind.ADD_NODE, mce, server) if mce and server else None


def requested_by(username: str) -> str:
    """The user's name as both workflows take it: at most ``MAX_REQUESTED_BY`` characters."""
    return username[:MAX_REQUESTED_BY]


def root_device_problems(device: str) -> list[str]:
    """Why ``device`` is not an install disk the workflow takes; empty when it is one."""
    if _ROOT_DEVICE.fullmatch(device):
        return []
    return [
        f"root_device {device!r} must be /dev/<name> or /dev/disk/by-path/<ID_PATH>: "
        "the only forms the installer takes"
    ]
