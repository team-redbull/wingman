"""The platform's workflows that build a Customer MCE and join a server to one (ADR-0082).

``create-upi-cluster`` builds an MCE on vSphere, opens the day1 merge request
that adds its folder and waits for a person to merge it.
``add-server-to-upi`` joins physical servers to an MCE's or a seed's own
cluster as Nodes, one run each: not Install servers (``add_server.py``), which
makes servers Agents for hosted clusters. A request names its servers, or picks
them by type and zone (``ServerPick``), as Install servers does by InfraEnv: an
MCE's own nodes have no InfraEnv. Wingman starts runs and shows them; the
procedure, its phases and its checks are the workflows'.

Run ids are the orchestrator's (``shared/workflow_ids.py``):
``create-upi-cluster-<cluster>``, a named server's
``add-server-to-upi-<cluster>_<server, lowercased>`` and a pick's
``add-server-to-upi-<cluster>_<type>-mtl[-<zone>]_<slot>``. No name holds an
underscore, so they split there. A cluster, a server and a slot each have one
id, reused by every run of theirs; a pick's server is only in its run.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_day1.domain.node_types import BARE_METAL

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
class ServerPick:
    """Let the workflow pick ``count`` free servers of a type, in ``zone`` or in any."""

    server_type: str
    """The type word of the servers' names (``r760`` of ``ocp-r760-mtl-site1-…``): what the
    workflow calls ``flavor``, no cluster flavor of Wingman's."""
    zone: str | None
    count: int

    @property
    def pool(self) -> str:
        """``r760-mtl-az1``, or ``r760-mtl`` for any zone: the pool in its runs' ids."""
        return "-".join(part for part in (self.server_type, BARE_METAL, self.zone) if part)


@dataclass(frozen=True, slots=True)
class AddNodesRequest:
    """Servers that join ``mce``'s own cluster, a run each, all installed on ``root_device``."""

    mce: str
    servers: tuple[str, ...] | ServerPick
    """Those servers, by name, or a pick."""
    root_device: str
    bond_mode: BondMode
    requested_by: str

    @property
    def what(self) -> str:
        """The servers in a few words: the one named, ``3 servers``, ``2 of r760-mtl-az1``."""
        if isinstance(self.servers, ServerPick):
            return f"{self.servers.count} of {self.servers.pool}"
        return self.servers[0] if len(self.servers) == 1 else f"{len(self.servers)} servers"


@dataclass(frozen=True, slots=True)
class MceRunTarget:
    """What a run's id says: its cluster, and a node run's server or the pool it picks from."""

    kind: RunKind
    mce: str
    server_name: str | None = None
    """A named server, lowercased as in the id."""
    pool: str | None = None
    """A pick's ``<type>-mtl[-<zone>]``: its server is not in its id."""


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


def pick_run_id(mce: str, pool: str, slot: int) -> str:
    """The id of every run in ``slot`` of a pick from ``pool`` for ``mce``."""
    return f"{ADD_NODE_PREFIX}{mce}_{pool}_{slot}"


def run_target(workflow_id: str) -> MceRunTarget | None:
    """What a run's id says; ``None`` for an id of neither shape."""
    created = workflow_id.removeprefix(CREATE_MCE_PREFIX)
    if created != workflow_id:
        return MceRunTarget(RunKind.CREATE, created) if created else None
    joined = workflow_id.removeprefix(ADD_NODE_PREFIX)
    if joined == workflow_id:
        return None
    mce, _, server = joined.partition("_")
    if not mce or not server:
        return None
    pool, _, slot = server.partition("_")
    if slot.isdigit():
        return MceRunTarget(RunKind.ADD_NODE, mce, pool=pool)
    return MceRunTarget(RunKind.ADD_NODE, mce, server)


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
