"""An MCE's own nodes: their role, their state and what each source knows (ADR-0082)."""

from __future__ import annotations

import pytest

from wingman_day1.domain.mce_capacity import NodeObservation
from wingman_day1.domain.mce_own_nodes import (
    NodeRole,
    NodeState,
    OwnNode,
    nodes_of_hub,
    nodes_of_server_scan,
)
from wingman_day1.domain.servers import ServerRow

MCE = "ocp4-prod-mce-site1-a"


def node(
    name: str,
    *,
    ready: bool = True,
    cordoned: bool = False,
    control_plane: bool = False,
    infra: bool = False,
) -> NodeObservation:
    return NodeObservation(name, ready, cordoned, control_plane, 250, infra=infra)


def test_the_workers_come_first_then_infra_then_the_control_plane_each_by_name() -> None:
    found = nodes_of_hub(
        [
            node("master-0", control_plane=True),
            node("infra-0", infra=True),
            node("worker-1"),
            node("worker-0"),
        ],
        {"worker-0": 60},
    )
    assert [(n.name, n.role) for n in found] == [
        ("worker-0", NodeRole.WORKER),
        ("worker-1", NodeRole.WORKER),
        ("infra-0", NodeRole.INFRA),
        ("master-0", NodeRole.CONTROL_PLANE),
    ]


def test_a_node_that_is_infra_and_control_plane_is_the_control_plane() -> None:
    (found,) = nodes_of_hub([node("compact-0", control_plane=True, infra=True)], {})
    assert found.role is NodeRole.CONTROL_PLANE


@pytest.mark.parametrize(
    ("ready", "cordoned", "state"),
    [
        (True, False, NodeState.READY),
        (True, True, NodeState.CORDONED),
        (False, False, NodeState.NOT_READY),
        (False, True, NodeState.NOT_READY),
    ],
)
def test_not_ready_says_more_than_cordoned(ready: bool, cordoned: bool, state: NodeState) -> None:
    (found,) = nodes_of_hub([node("worker-0", ready=ready, cordoned=cordoned)], {})
    assert found.state is state


def test_a_node_with_no_pod_has_0_and_unread_pods_are_unknown() -> None:
    (none,) = nodes_of_hub([node("worker-0")], {})
    (unread,) = nodes_of_hub([node("worker-0")], None)
    assert (none.pods, none.allocatable_pods) == (0, 250)
    assert (unread.pods, unread.allocatable_pods) == (None, 250)


def test_server_scan_has_the_servers_installed_in_the_mce_itself_and_no_state() -> None:
    def row(name: str, state: str, cluster: str | None, mce: str | None = None) -> ServerRow:
        return ServerRow(name, name, state, "HEALTHY", cluster_name=cluster, mce=mce)

    rows = [
        row("ocp-b", "INSTALLED", MCE),
        row("ocp-a", "INSTALLED", MCE),
        # A hosted cluster's node, a spare Agent and a free server are not the MCE's own
        row("ocp-c", "INSTALLED", "ocp4-prod-lark-site1", MCE),
        row("ocp-d", "INSTALLED_TO_INVENTORY", None, MCE),
        row("ocp-e", "AVAILABLE", None),
        row("ocp-f", "INSTALLED", "ocp4-prod-mce-site1-b"),
    ]
    worker = NodeRole.WORKER
    assert nodes_of_server_scan(rows, MCE) == (OwnNode("ocp-a", worker), OwnNode("ocp-b", worker))
