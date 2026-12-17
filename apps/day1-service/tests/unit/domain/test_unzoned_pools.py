"""Who may draw from an unzoned InfraEnv (ADR-0072's 2026-12-17 amendment).

A customer cluster, through its node type's row with no zone, and a KV cluster,
as its own NodePool, both draw from an unzoned bare-metal InfraEnv; a kind left
out of ``TAKES_UNZONED`` is refused. No cluster draws from an unzoned KubeVirt
one, which create-vm refuses.
"""

from __future__ import annotations

from typing import Any

import pytest

from wingman_core.domain.cluster_kinds import HostedClusterKind
from wingman_day1.domain import unzoned_pools
from wingman_day1.domain.cluster_file import edit_problems as file_edit_problems
from wingman_day1.domain.unzoned_pools import (
    edit_problems,
    flavor_problems,
    input_problems,
    pool_problem,
)

TENANT, KV = HostedClusterKind.TENANT, HostedClusterKind.KV
VM = (
    "InfraEnv c300-kv32 has no zone: a VM is made on one of its zone's KV clusters, so a "
    "KubeVirt InfraEnv must be `<flavor>-kv<cpu>-<zone>` (`c200-kv32-az1`)"
)


def entry(infra_env: str) -> dict[str, Any]:
    return {"infraEnvName": infra_env, "name": infra_env, "replicas": 1}


def test_both_kinds_draw_from_an_unzoned_bare_metal_infra_env() -> None:
    for kind in (TENANT, KV):
        for name in ("c300-mtl", "c300-mtl-az1", "c300-kv32-az1", "dell-r660-site1-128c"):
            assert pool_problem(name, kind) is None


def test_a_kind_left_out_of_the_set_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    """The one place to change if the user takes it back for KV clusters (being confirmed)."""
    monkeypatch.setattr(unzoned_pools, "TAKES_UNZONED", frozenset({TENANT}))
    assert (
        pool_problem("c300-mtl", KV)
        == "InfraEnv c300-mtl has no zone, and a kv cluster draws from none"
    )
    assert pool_problem("c300-mtl", TENANT) is None


def test_no_cluster_draws_from_an_unzoned_kubevirt_infra_env_as_create_vm_refuses_it() -> None:
    assert pool_problem("c300-kv32", TENANT) == VM
    assert pool_problem("c300-kv32", KV) == VM


def test_a_create_names_each_nodepool_and_zone_that_draws_from_one() -> None:
    inputs = {
        "nodepools": [
            {"infra_env": "c300-kv32", "replicas": 2},
            {"node_type": "c300-kv32", "zones": [{"infra_env": "c300-kv32", "replicas": 0}]},
            {"node_type": "c300-mtl", "zones": [{"infra_env": "c300-mtl", "replicas": 1}]},
        ]
    }
    assert input_problems(inputs, TENANT) == [
        f"nodepools[0].infra_env: {VM}",
        f"nodepools[1].zones[0].infra_env: {VM}",
    ]


def test_an_edit_checks_only_the_nodepools_it_adds() -> None:
    old = {"nodepool": [entry("c300-kv32")]}
    new = {"nodepool": [entry("c300-kv32"), entry("c300-mtl"), {**entry("c300-kv32"), "name": "x"}]}
    for kind in (TENANT, KV):
        assert edit_problems(old, new, kind=kind) == [
            f"nodepool[2].infraEnvName: a new NodePool may not use it: {VM}"
        ]


def test_every_edit_of_a_file_checks_the_nodepools_it_adds() -> None:
    head = 'owner: {merkaz: "1", anaf: "2", mador: "3"}\nmastertag: 4.18.22\nnodepool:\n'
    pool = "- infraEnvName: c300-mtl\n  name: c300-mtl\n  replicas: 1\n"
    assert (
        file_edit_problems(
            head + pool, head + pool + pool.replace("name: c300-mtl", "name: c300-mtl-gpu")
        )
        == []
    )
    added = head + pool + pool.replace("c300-mtl", "c300-kv32")
    (problem,) = file_edit_problems(head + pool, added, kind=KV)
    assert problem == f"nodepool[1].infraEnvName: a new NodePool may not use it: {VM}"


def test_a_flavor_never_presets_an_unzoned_kubevirt_infra_env() -> None:
    preset = {"nodepools": [{"infra_env": "c300-kv32"}, {"infra_env": "c300-mtl"}]}
    assert flavor_problems(preset) == [f"nodepools[0].infra_env: {VM}"]
