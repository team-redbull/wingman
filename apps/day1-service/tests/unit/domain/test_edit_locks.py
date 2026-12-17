"""An edit may not break its flavor: drift's comparison before and after (ADR-0075, point 2)."""

from __future__ import annotations

import copy
from typing import Any

import yaml

from wingman_core.domain.git import RepoPath
from wingman_core.testing.fixtures import default_fixture_root
from wingman_day1.domain.cluster_file import load_values
from wingman_day1.domain.cluster_header import Provenance
from wingman_day1.domain.edit_locks import (
    CHANGE_THE_FLAVOR,
    broken_locks,
    edit_lock_problems,
    link_problems,
    shown,
)
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.specs import ClusterSpec, parse_spec
from wingman_day1.domain.value_drift import value_drift

FIXTURES = default_fixture_root()
MC_FILES = FIXTURES / "gitops-day1" / "platform-config" / "mc-files"
LARK = (
    FIXTURES / "gitops-day1/platform-config/sites/site1/mces/ocp4-prod-mce-site1-a"
    "/hostedClusters/ocp4-prod-lark-site1.yaml"
)
CATALOG = MachineConfigCatalog.from_files(
    RepoPath(f"mc-files/{p.relative_to(MC_FILES).as_posix()}")
    for p in MC_FILES.rglob("*")
    if p.is_file()
)
CLUSTER = "prod-lark-site1"
DELL = "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb"
STORAGE = "prod-lark-site1-dell-r760-site1-64c-512gb-20tb"
STORAGE_LABEL = {"node-role.kubernetes.io/storage": ""}
RULE = [{"name": "nm-conf"}, {"name": "workers-chrony-configuration"}]


def flavor(values: dict[str, Any], *locked: str) -> ClusterSpec:
    document = {
        "metadata": {"name": "gold", "version": "1.2.0"},
        "spec": {"day1": {"values": values, "locked_paths": list(locked)}},
    }
    return parse_spec(yaml.safe_dump(document), expected_name="gold")


def lark() -> dict[str, Any]:
    """The fixture cluster: owner 1234/56/7, two nodepools on two InfraEnvs."""
    return load_values(LARK.read_text())


def problems(spec: ClusterSpec, current: dict[str, Any], edited: dict[str, Any]) -> list[str]:
    return edit_lock_problems(spec, current, edited, cluster_name=CLUSTER, catalog=CATALOG)


def edited(change: Any) -> dict[str, Any]:
    values = copy.deepcopy(lark())
    change(values)
    return values


OWNERS = flavor({"owner_anaf": "56", "owner_mador": "8"}, "owner_anaf", "owner_mador")


def test_an_edit_that_breaks_a_held_lock_is_refused_naming_it_and_the_flavors_value() -> None:
    changed = edited(lambda v: v["owner"].update(anaf="57"))
    assert problems(OWNERS, lark(), changed) == [
        f'owner.anaf: flavor gold v1.2.0 locks it to "56"; {CHANGE_THE_FLAVOR}'
    ]


def test_a_lock_drifted_before_blocks_no_unrelated_edit_nor_a_change_of_itself() -> None:
    """mador is 7 against the flavor's 8: drifted outside Wingman, it stays drift."""
    unrelated = edited(lambda v: v["nodepool"][0].update(replicas=5))
    assert problems(OWNERS, lark(), unrelated) == []
    still_drifted = edited(lambda v: v["owner"].update(mador="9"))
    assert problems(OWNERS, lark(), still_drifted) == []
    held = edited(lambda v: v["owner"].update(mador="8"))
    assert problems(OWNERS, lark(), held) == [], "bringing it to the flavor is allowed"


def test_a_nodepool_lock_names_the_nodepool_and_holds_by_its_name_not_its_position() -> None:
    labels = flavor({"nodepools": [{}, {"node_labels": STORAGE_LABEL}]}, "nodepools[1].node_labels")
    dropped = edited(lambda v: v["nodepool"][1].pop("nodeLabels"))
    assert problems(labels, lark(), dropped) == [
        f"nodepool[1].nodeLabels ({STORAGE}): flavor gold v1.2.0 locks it to "
        f'{{"node-role.kubernetes.io/storage": ""}}; {CHANGE_THE_FLAVOR}'
    ]
    relabelled = edited(lambda v: v["nodepool"][1]["nodeLabels"].update(tier="gold"))
    assert len(problems(labels, lark(), relabelled)) == 1


def test_the_configs_rule_holds_on_each_nodepool_and_on_one_the_edit_adds() -> None:
    rule = flavor({"nodepools": [{"configs": RULE}]}, "nodepools[*].configs")
    before = lark()
    before["nodepool"][0]["configs"] = [
        {"name": "nm-conf-prod-lark-site1-dell"},
        {"name": "workers-chrony-configuration"},
    ]
    assert len(value_drift(rule.locks(), before, cluster_name=CLUSTER, catalog=CATALOG)) == 1, (
        "lark's storage nodepool keeps a config the rule does not have: drifted before"
    )
    after = copy.deepcopy(before)
    after["nodepool"][0]["configs"].pop()  # the chrony config, which the rule locks
    (problem,) = problems(rule, before, after)
    assert problem.startswith(
        f"nodepool[0].configs ({DELL}): flavor gold v1.2.0 locks it to "
        "[nm-conf-prod-lark-site1-dell, workers-chrony-configuration]; "
    )

    added = copy.deepcopy(before)
    added["nodepool"].insert(
        0,
        {
            "infraEnvName": "hp-gen11-site1-64c",
            "configs": [{"name": "nm-conf-prod-lark-site1-cisco"}, {"name": "nic-ring-buffer"}],
        },
    )
    (problem,) = problems(rule, before, added)
    assert problem.startswith("nodepool[0].configs (prod-lark-site1-hp-gen11-site1-64c): ")
    holds = copy.deepcopy(added)
    holds["nodepool"][0]["configs"][1] = {"name": "workers-chrony-configuration"}
    assert problems(rule, before, holds) == [], "every other nodepool moved one down, unbroken"


def test_removing_a_flavors_nodepool_is_no_broken_lock() -> None:
    """ADR-0075 rejects refusing it: the position the file no longer has is not refused."""
    labels = flavor({"nodepools": [{}, {"node_labels": STORAGE_LABEL}]}, "nodepools[1].node_labels")
    one = edited(lambda v: v["nodepool"].pop())
    assert problems(labels, lark(), one) == []


def test_replicas_are_never_a_lock() -> None:
    sized = flavor({"nodepools": [{"replicas": 3}]}, "nodepools[0].replicas")
    assert problems(sized, lark(), edited(lambda v: v["nodepool"][0].update(replicas=9))) == []


def test_a_logical_nodepools_lock_is_held_on_each_zone() -> None:
    """ADR-0072: one NodePool per zone; the zone label is each NodePool's own, never the lock."""
    zones: list[dict[str, Any]] = [
        {
            "infraEnvName": f"r760-mtl-az{z}",
            "name": f"r760-mtl-az{z}-db",
            "replicas": 1,
            "nodeLabels": {"tier": "db", "topology.kubernetes.io/zone": f"az{z}"},
        }
        for z in (1, 2, 3)
    ]
    before: dict[str, Any] = {"mastertag": "4.18.22", "nodepool": zones}
    spec = flavor({"nodepools": [{"node_labels": {"tier": "db"}}]}, "nodepools[0].node_labels")
    after = copy.deepcopy(before)
    after["nodepool"][1]["nodeLabels"]["tier"] = "cache"
    (problem,) = problems(spec, before, after)
    assert problem.startswith(
        "nodepool[1].nodeLabels (r760-mtl-az2-db): flavor gold v1.2.0 locks it to "
        '{"tier": "db", "topology.kubernetes.io/zone": "az2"}'
    )


def test_broken_locks_are_those_after_the_edit_that_were_not_drifted_before() -> None:
    before = value_drift(OWNERS.locks(), lark(), cluster_name=CLUSTER, catalog=CATALOG)
    after = value_drift(
        OWNERS.locks(),
        edited(lambda v: v["owner"].update(anaf="1")),
        cluster_name=CLUSTER,
        catalog=CATALOG,
    )
    assert [str(d.file_key) for d in before] == ["owner.mador"]
    assert [str(d.file_key) for d in broken_locks(before, after)] == ["owner.anaf"]


def test_an_edit_keeps_the_headers_link_to_the_flavor() -> None:
    gold = Provenance("gold", "1.2.0")
    assert link_problems(gold, Provenance("gold", "1.2.0")) == []
    for other in (Provenance("gold", "1.3.0"), Provenance("silver", "1.2.0"), Provenance()):
        (problem,) = link_problems(gold, other)
        assert problem.startswith("# specName, # specVersion: the header says this cluster ")
        assert "follows flavor gold v1.2.0; an edit must leave it as it is" in problem


def test_a_locked_value_is_shown_as_the_file_has_it() -> None:
    assert shown([{"name": "a"}, {"name": "b"}]) == "[a, b]"
    assert shown(["tuned-a"]) == "[tuned-a]"
    assert shown([]) == "[]"
    assert shown({"b": "2", "a": ""}) == '{"a": "", "b": "2"}'
    assert shown("kubevirt") == '"kubevirt"'
    assert shown(True) == "true"
    mirrors = [{"source": "quay.io", "mirrors": ["mirror.example/quay"]}]
    assert shown(mirrors).startswith("quay.io")
