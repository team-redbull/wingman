"""The update-nodepool workflow's types and the page's own reading of a cluster file (ADR-0062)."""

from __future__ import annotations

import yaml

from wingman_day1.domain.scale import (
    FileNodePool,
    ScaleRun,
    error_type,
    file_nodepools,
    scale_name,
    scale_workflow_id,
)
from wingman_day1.domain.scale_down_policy import POLICIES, policy_of

FILE = """\
nodepool:
- infraEnvName: cisco-m6-bat-yam-64c-512gb-zone-a
  replicas: 3
- infraEnvName: cisco-m6-bat-yam-64c-512gb-zone-b
  replicas: 2
- name: big
  infraEnvName: dell-r760-128c
- agentLabelSelector:
    nodeLabelValue: hp-gen11
  replicas: two
- labels: {}
"""


def pools(text: str = FILE) -> tuple[FileNodePool, ...]:
    return file_nodepools(yaml.safe_load(text), cluster_name="prod-alpha")


def test_the_run_id_is_the_file_stem_with_the_workflows_prefix() -> None:
    assert scale_workflow_id("ocp4-prod-alpha") == "update-nodepool-ocp4-prod-alpha"
    assert ScaleRun("update-nodepool-ocp4-prod-alpha", "running").cluster == "ocp4-prod-alpha"


def test_a_nodepool_is_named_as_the_chart_names_it_or_not_at_all() -> None:
    assert scale_name({"name": "big", "infraEnvName": "x"}, cluster_name="c") == "big"
    assert scale_name({"infraEnvName": "x"}, cluster_name="c") == "c-x"
    assert scale_name({"agentLabelSelector": {"nodeLabelValue": "y"}}, cluster_name="c") == "c-y"
    assert scale_name({"replicas": 2}, cluster_name="c") is None


def test_the_files_nodepools_carry_their_infraenv_and_replicas() -> None:
    found = pools()
    assert [(p.name, p.infra_env, p.replicas) for p in found] == [
        ("prod-alpha-cisco-m6-bat-yam-64c-512gb-zone-a", "cisco-m6-bat-yam-64c-512gb-zone-a", 3),
        ("prod-alpha-cisco-m6-bat-yam-64c-512gb-zone-b", "cisco-m6-bat-yam-64c-512gb-zone-b", 2),
        ("big", "dell-r760-128c", 1),
        ("prod-alpha-hp-gen11", "hp-gen11", None),
        (None, None, 1),
    ]
    assert found[4].label == "nodepool[4]"
    assert found[4].unnamed is not None and "cannot be named" in found[4].unnamed
    assert found[0].unnamed is None


def test_a_nodepools_scale_down_policy_is_its_entrys_annotation_as_written() -> None:
    text = """\
nodepool:
- infraEnvName: dell-r660-zone-a
  annotations:
    redbull.io/scale-down-policy: fewest-pods
- infraEnvName: dell-r660-zone-b
  annotations:
    redbull.io/scale-down-policy: newest-first
    example.com/other: x
- infraEnvName: dell-r660-zone-c
  labels:
    redbull.io/scale-down-policy: least-utilized
"""
    assert [p.scale_down_policy for p in pools(text)] == ["fewest-pods", "newest-first", None]
    requested = {"annotations": {"redbull.io/scale-down-policy": "least-requested"}}
    assert policy_of(requested) == "least-requested"
    assert policy_of({"annotations": None}) is None
    assert policy_of({"annotations": ["redbull.io/scale-down-policy"]}) is None
    assert policy_of({"annotations": {"redbull.io/scale-down-policy": None}}) is None
    assert policy_of({}) is None
    assert [p.scale_down_policy for p in pools()] == [None] * 5


def test_the_policies_are_the_workflows_enum() -> None:
    assert POLICIES == ("fewest-pods", "least-requested", "least-utilized")


def test_the_error_type_is_read_from_the_words_when_they_name_one() -> None:
    child = (
        "scale-down-nodepool-ocp4-prod-alpha failed — ArgoSyncRefusedError: something else is "
        "out of sync. Its history has the detail"
    )
    assert error_type(child) == "ArgoSyncRefusedError"
    assert error_type("the cluster has no NodePool x, on the MCE or in day1") is None
    assert error_type(None) is None
