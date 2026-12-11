"""A sync request's rules and the MR's words for what rolls (``domain.sync_effects``, ADR-0037)."""

from __future__ import annotations

from wingman_day1.domain.input_paths import InputPath
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.nodepool_configs import network_choice_problems
from wingman_day1.domain.sync_effects import (
    Rebooting,
    hardware_problems,
    mc_files_warnings,
    rolling_lines,
)
from wingman_day1.domain.value_drift import NodepoolRef, ValueDrift

POOL = NodepoolRef(1, "prod-x-site1-r760")


def configs(*, added: tuple[str, ...] = (), needs_hardware: bool = False) -> ValueDrift:
    return ValueDrift(
        lock=InputPath.parse("nodepools[1].configs"),
        file_key=InputPath.parse("nodepool[1].configs"),
        flavor_value=[],
        cluster_value=[],
        nodepool=POOL,
        added=added,
        needs_decision="choose the nodepool's network hardware" if needs_hardware else None,
        needs_hardware=needs_hardware,
    )


# ── hardware_problems ────────────────────────────────────────────────────────


def test_a_hardware_choice_for_a_nodepool_that_needs_none_is_refused() -> None:
    problems = hardware_problems(
        {0: "dell"}, [configs(needs_hardware=True)], MachineConfigCatalog(), cluster_name="c"
    )

    assert problems == [
        "hardware: nodepool[0] needs no hardware choice; its own network config is used"
    ]


def test_a_hardware_choice_is_checked_as_the_nodepool_s_network_config() -> None:
    catalog = MachineConfigCatalog()

    problems = hardware_problems(
        {1: "dell"}, [configs(needs_hardware=True)], catalog, cluster_name="c"
    )

    assert problems == network_choice_problems(
        "hardware: nodepool[1]", "dell", catalog, cluster_name="c"
    )
    assert problems[0].startswith("hardware: nodepool[1]: no hardware type 'dell'")


def test_no_hardware_choice_has_no_problem() -> None:
    assert hardware_problems({}, [configs()], MachineConfigCatalog(), cluster_name="c") == []


# ── mc_files_warnings ────────────────────────────────────────────────────────


def test_configs_an_explicit_mc_files_does_not_name_are_a_warning() -> None:
    (warning,) = mc_files_warnings({"mcFiles": ["kdump"]}, [configs(added=("kdump", "b", "a"))])

    assert "a, b are not among them" in warning
    assert "Wingman never writes mcFiles" in warning


def test_no_mc_files_or_every_added_config_named_is_no_warning() -> None:
    assert mc_files_warnings({}, [configs(added=("a",))]) == []
    assert mc_files_warnings({"mcFiles": ["a"]}, [configs(added=("a",))]) == []


# ── rolling_lines ────────────────────────────────────────────────────────────


def test_nothing_rolling_says_nothing() -> None:
    assert rolling_lines([]) == []


def test_configs_roll_the_nodes_and_tuning_may_reboot_them() -> None:
    lines = rolling_lines(
        [
            Rebooting(POOL, 3),
            Rebooting(NodepoolRef(2, "gpu"), None, configs=False, tuning=True),
        ]
    )

    assert "**Merging rolls nodes.**" in lines[1]
    assert lines[2] == (
        "- `prod-x-site1-r760` (3 nodes): drained and rebooted in place, one node at a time"
    )
    assert "**Their nodes may reboot.**" in lines[4]
    assert lines[5] == "- `gpu`"
    assert lines[-1] == "Merge in a window the cluster's owners accept."
