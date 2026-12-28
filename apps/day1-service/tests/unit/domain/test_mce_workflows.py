"""The two workflows' ids, and the disks the installer takes (ADR-0082)."""

from __future__ import annotations

import pytest

from wingman_day1.domain.mce_workflows import (
    MceRunTarget,
    RunKind,
    ServerPick,
    add_node_run_id,
    create_run_id,
    pick_run_id,
    requested_by,
    root_device_problems,
    run_target,
)

MCE = "ocp4-prod-mce-site1-a"
SERVER = "ocp-r760-mtl-site1-DLFAKE0801"


def test_a_runs_id_says_its_mce_and_its_server() -> None:
    assert create_run_id(MCE) == f"create-upi-cluster-{MCE}"
    assert run_target(create_run_id(MCE)) == MceRunTarget(RunKind.CREATE, MCE)
    node = add_node_run_id(MCE, SERVER)
    assert node == f"add-server-to-upi-{MCE}_ocp-r760-mtl-site1-dlfake0801"
    assert run_target(node) == MceRunTarget(RunKind.ADD_NODE, MCE, SERVER.lower())


@pytest.mark.parametrize(("zone", "pool"), [("az1", "r760-mtl-az1"), (None, "r760-mtl")])
def test_a_picks_run_id_says_its_pool_and_never_a_server(zone: str | None, pool: str) -> None:
    pick = ServerPick("r760", zone, 2)
    assert pick.pool == pool
    run = pick_run_id(MCE, pick.pool, 12)
    assert run == f"add-server-to-upi-{MCE}_{pool}_12"
    assert run_target(run) == MceRunTarget(RunKind.ADD_NODE, MCE, server_name=None, pool=pool)


@pytest.mark.parametrize(
    "workflow_id",
    [
        "create-upi-cluster-",
        f"add-server-to-upi-{MCE}",
        f"add-server-to-upi-{MCE}_",
        "add-server-to-upi-_ocp-r760",
        f"add-server-to-mce-{MCE}_{SERVER}",
        "",
    ],
)
def test_an_id_of_neither_shape_says_nothing(workflow_id: str) -> None:
    assert run_target(workflow_id) is None


@pytest.mark.parametrize(
    "device",
    [
        "/dev/sda",
        "/dev/nvme0n1",
        "/dev/disk/by-path/pci-0000:3b:00.0-scsi-0:2:0:0",
        "/dev/disk/by-path/pci-0000:01:00.0-nvme-1",
    ],
)
def test_the_disks_the_installer_takes(device: str) -> None:
    assert root_device_problems(device) == []


@pytest.mark.parametrize(
    "device",
    [
        "sda",
        "/dev/",
        "/dev/sda ",
        "/dev/sda\n",
        "/dev/disk/by-id/wwn-0x5000",
        "/dev/disk/by-path/",
        "/dev/mapper/a/b",
        "/dev/sda;reboot",
        "/dev/../etc/passwd",
    ],
)
def test_any_other_disk_is_refused_in_full(device: str) -> None:
    [problem] = root_device_problems(device)
    assert "/dev/disk/by-path/<ID_PATH>" in problem


def test_who_asked_is_cut_to_what_the_workflows_take() -> None:
    assert requested_by("alice") == "alice"
    assert len(requested_by("a" * 200)) == 128
