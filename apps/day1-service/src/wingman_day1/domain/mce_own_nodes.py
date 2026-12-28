"""The nodes of an MCE's or a seed's own cluster, as its page shows them (ADR-0082).

Not its hosted clusters' nodes (``nodes.py``) and not its Agents. From the
MCE's API every node with its role, its state and how full it is. Where that
cannot be read, from server-scan: its ``openshift-nodes`` job on the MCE
records the physical workers as ``INSTALLED`` under the MCE's name, so VMs,
infra and control-plane nodes are missing there and nothing says how a node is.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from enum import StrEnum

from wingman_day1.domain.inventory import INSTALLED_STATE
from wingman_day1.domain.mce_capacity import NodeObservation
from wingman_day1.domain.servers import ServerRow


class NodeRole(StrEnum):
    """What a node is for, in the order the page lists them."""

    WORKER = "worker"
    INFRA = "infra"
    CONTROL_PLANE = "control-plane"


class NodeState(StrEnum):
    """How a node is, by the first that applies."""

    NOT_READY = "not-ready"
    CORDONED = "cordoned"
    READY = "ready"


@dataclass(frozen=True, slots=True)
class OwnNode:
    """One node of the MCE itself; what its source does not say is ``None``."""

    name: str
    role: NodeRole
    state: NodeState | None = None
    pods: int | None = None
    """Pods that are not ``Succeeded`` or ``Failed``."""
    allocatable_pods: int | None = None


_ORDER = {role: place for place, role in enumerate(NodeRole)}


def _role(node: NodeObservation) -> NodeRole:
    """Its role; one that is several (a compact MCE's) is the control plane first, then infra."""
    if node.control_plane:
        return NodeRole.CONTROL_PLANE
    return NodeRole.INFRA if node.infra else NodeRole.WORKER


def _state(node: NodeObservation) -> NodeState:
    if not node.ready:
        return NodeState.NOT_READY
    return NodeState.CORDONED if node.unschedulable else NodeState.READY


def _listed(nodes: Iterable[OwnNode]) -> tuple[OwnNode, ...]:
    return tuple(sorted(nodes, key=lambda node: (_ORDER[node.role], node.name)))


def nodes_of_hub(
    nodes: Iterable[NodeObservation], pods: Mapping[str, int] | None
) -> tuple[OwnNode, ...]:
    """The MCE's nodes as its API has them; ``pods`` is ``None`` when they were not read."""
    return _listed(
        OwnNode(
            node.name,
            _role(node),
            _state(node),
            None if pods is None else pods.get(node.name, 0),
            node.allocatable_pods,
        )
        for node in nodes
    )


def nodes_of_server_scan(rows: Iterable[ServerRow], mce: str) -> tuple[OwnNode, ...]:
    """The servers server-scan has as ``mce``'s own workers; its name is matched exactly."""
    return _listed(
        OwnNode(row.name, NodeRole.WORKER)
        for row in rows
        if row.state == INSTALLED_STATE and row.cluster_name == mce
    )
