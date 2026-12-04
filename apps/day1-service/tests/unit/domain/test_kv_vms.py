"""A KV cluster's VMs: its collector's ids, each VM's place and size, and the counts (ADR-0074)."""

from __future__ import annotations

import pytest

from wingman_day1.domain.kv_vms import (
    ClusterCount,
    KvVm,
    MceCount,
    VmPlace,
    VmSize,
    count_vms,
    known_clusters,
    kubevirt_cluster_slug,
    kubevirt_manager_id,
    kv_vms,
    manager_ids,
    place_of,
    vm_size,
)
from wingman_day1.domain.names import HostedClusterNaming, HostedClusterRef
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.servers import ManagedServer

PROD = "ocp4-prod-mce-site1-a"
PREP = "ocp4-prep-mce-site1-a"
HERON = ClusterRef("site1", PROD, "ocp4-prod-heron-site1")
KARNIOL = ClusterRef("site1", PROD, "ocp4-prod-karniol-site1")
EYAL = ClusterRef("site1", PREP, "ocp4-prep-eyal-site1")
KV_A = ClusterRef("site1", "ocp4-prod-seed-site1-az1-a", "ocp4-prod-kv-site1-az1-a")


def vm(
    name: str,
    state: str = "INSTALLED",
    *,
    cluster: str | None = None,
    mce: str | None = None,
    id_: str | None = None,
) -> ManagedServer:
    return ManagedServer(
        id=id_ or f"srv_{name}",
        name=name,
        manager_id="mgr_kubevirt_ocp4-prod-kv-site1-az1-a",
        state=state,
        health="HEALTHY",
        cluster_name=cluster,
        mce=mce,
    )


@pytest.mark.parametrize(
    ("cluster", "manager_id"),
    [
        # server-scan's own cases (tests/unit/tools/test_run_collector.py)
        ("ocp4-tlv", "mgr_kubevirt_ocp4-tlv"),
        ("  OCP4_TLV.prod  ", "mgr_kubevirt_ocp4-tlv-prod"),
        ("-hub cluster!-", "mgr_kubevirt_hub-cluster"),
        ("ocp4-prod-kv-site1-az1-a", "mgr_kubevirt_ocp4-prod-kv-site1-az1-a"),
        ("prod-kv-site1-az1-a", "mgr_kubevirt_prod-kv-site1-az1-a"),
    ],
)
def test_a_collector_s_manager_id_is_its_cluster_s_slug(cluster: str, manager_id: str) -> None:
    assert kubevirt_manager_id(cluster) == manager_id


def test_a_name_with_nothing_usable_has_no_slug_and_no_manager() -> None:
    assert kubevirt_cluster_slug(" !! __ ") == ""
    assert kubevirt_manager_id(" !! ") is None


def test_both_names_a_kv_cluster_s_nodes_go_by_are_asked_hosted_cluster_first() -> None:
    hosted = HostedClusterNaming().for_file("ocp4-prod-kv-site1-az1-a")
    assert manager_ids(hosted) == (
        "mgr_kubevirt_ocp4-prod-kv-site1-az1-a",
        "mgr_kubevirt_prod-kv-site1-az1-a",
    )


def test_the_sandbox_s_names_keep_the_stem_and_a_name_with_no_slug_is_not_asked() -> None:
    sandbox = HostedClusterNaming(strip_prefix="").for_file("ocp4-prod-kv-site1-az1-a")
    assert manager_ids(sandbox) == (
        "mgr_kubevirt_ocp4-ocp4-prod-kv-site1-az1-a",
        "mgr_kubevirt_ocp4-prod-kv-site1-az1-a",
    )
    assert manager_ids(HostedClusterRef("")) == ("mgr_kubevirt_ocp4",)


@pytest.mark.parametrize(
    ("name", "size"),
    [
        ("ocp-c200-kv32-site1-k7q2m9xd", VmSize("c200", "kv32", 32, 240.0)),
        ("ocp-c200n-kv8-five-a1b2c3d4", VmSize("c200n", "kv8", 8, 60.0)),
        ("ocp-c200-kv1-site1-a1b2c3d4", VmSize("c200", "kv1", 1, 7.5)),
        ("ocp-c200-mtl-site1-fch2145v1ab", None),
        ("vm-scratch-test", None),
    ],
)
def test_a_vm_s_size_is_in_its_name(name: str, size: VmSize | None) -> None:
    assert vm_size(name) == size


@pytest.mark.parametrize(
    ("state", "place"),
    [
        ("INSTALLED", VmPlace.IN_CLUSTER),
        ("INSTALLED_TO_INVENTORY", VmPlace.SPARE),
        ("AVAILABLE", VmPlace.NOT_INSTALLED),
        ("SOMETHING_NEW", VmPlace.NOT_INSTALLED),
    ],
)
def test_server_scan_s_membership_is_where_a_vm_is(state: str, place: VmPlace) -> None:
    assert place_of(vm("ocp-c200-kv8-site1-a1b2c3d4", state)) == place


def test_a_cluster_file_is_known_by_its_hosted_cluster_and_bare_name() -> None:
    known = known_clusters([HERON, EYAL], HostedClusterNaming())
    assert known["ocp4-prod-heron-site1"] == HERON
    assert known["prod-heron-site1"] == HERON
    assert known["prep-eyal-site1"] == EYAL
    sandbox = known_clusters([HERON], HostedClusterNaming(strip_prefix=""))
    assert sandbox["ocp4-ocp4-prod-heron-site1"] == HERON
    assert sandbox["ocp4-prod-heron-site1"] == HERON


def test_a_name_two_files_share_is_no_one_s() -> None:
    twin = ClusterRef("site2", "ocp4-prod-mce-site2-a", HERON.name)
    assert "ocp4-prod-heron-site1" not in known_clusters([HERON, twin], HostedClusterNaming())


def test_each_vm_is_placed_sized_and_matched_to_its_cluster_file() -> None:
    known = known_clusters([HERON, KARNIOL], HostedClusterNaming())
    found = kv_vms(
        [
            vm("ocp-c200-kv8-site1-n0000001", "AVAILABLE"),
            vm("ocp-c200-kv16-site1-s0000001", "INSTALLED_TO_INVENTORY", mce=PROD),
            vm("ocp-c200-kv32-site1-h0000001", cluster="ocp4-prod-heron-site1", mce=PROD),
            vm("ocp-c200-kv32-site1-k0000001", cluster="prod-karniol-site1", mce=PROD),
            vm("ocp-c200-kv32-site1-w0000001", cluster="ocp4-prod-swift-site1", mce=PROD),
        ],
        known,
    )
    assert [(v.server.name, v.place, v.cluster) for v in found] == [
        ("ocp-c200-kv32-site1-h0000001", VmPlace.IN_CLUSTER, HERON),
        ("ocp-c200-kv32-site1-k0000001", VmPlace.IN_CLUSTER, KARNIOL),
        ("ocp-c200-kv32-site1-w0000001", VmPlace.IN_CLUSTER, None),
        ("ocp-c200-kv16-site1-s0000001", VmPlace.SPARE, None),
        ("ocp-c200-kv8-site1-n0000001", VmPlace.NOT_INSTALLED, None),
    ]
    assert found[0].size == VmSize("c200", "kv32", 32, 240.0)
    assert (found[3].mce, found[3].cluster_name) == (PROD, None)


def test_a_vm_not_installed_is_in_no_mce_whatever_its_record_says() -> None:
    (stray,) = kv_vms([vm("ocp-c200-kv8-site1-a1", "AVAILABLE", cluster="x", mce=PROD)], {})
    assert (stray.mce, stray.cluster_name, stray.cluster) == (None, None, None)


def test_a_vm_both_collectors_list_is_listed_once() -> None:
    same = vm("ocp-c200-kv8-site1-a1", "AVAILABLE", id_="srv_1")
    assert len(kv_vms([same, same], {})) == 1


def test_the_vms_are_counted_by_place_mce_and_tenant_cluster() -> None:
    vms: tuple[KvVm, ...] = kv_vms(
        [
            vm("a1", cluster="ocp4-prod-heron-site1", mce=PROD),
            vm("a2", cluster="ocp4-prod-heron-site1", mce=PROD),
            vm("a3", cluster="prod-karniol-site1", mce=PROD),
            vm("a4", cluster="ocp4-prep-eyal-site1", mce=PREP),
            vm("a5", "INSTALLED_TO_INVENTORY", mce=PROD),
            vm("a6", "INSTALLED_TO_INVENTORY", mce=PREP),
            vm("a7", "AVAILABLE"),
            vm("a8", cluster="ocp4-prod-lost-site1"),
        ],
        {},
    )
    counts = count_vms(vms)
    assert (counts.total, counts.in_clusters, counts.spares, counts.not_installed) == (8, 5, 2, 1)
    assert (counts.clusters, counts.mces) == (4, 2)
    assert counts.by_mce == (
        MceCount(PREP, in_clusters=1, spares=1, clusters=1),
        MceCount(PROD, in_clusters=3, spares=1, clusters=2),
    )
    assert counts.by_cluster == (
        ClusterCount("ocp4-prod-lost-site1", None, 1),
        ClusterCount("ocp4-prep-eyal-site1", PREP, 1),
        ClusterCount("ocp4-prod-heron-site1", PROD, 2),
        ClusterCount("prod-karniol-site1", PROD, 1),
    )


def test_no_vms_count_as_nothing() -> None:
    counts = count_vms(())
    assert (counts.total, counts.clusters, counts.mces, counts.by_mce) == (0, 0, 0, ())
