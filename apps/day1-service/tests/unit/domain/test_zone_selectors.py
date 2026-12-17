"""A zone's NodePool on a shared InfraEnv selects its zone's Agents (ADR-0073).

The request's zones by Agent label, the spread into physical nodepools (the
selector, the zone label, the name), the guards (the setting, the rendered
file, a flavor, an edit), and the file read back as one logical nodepool with
no false drift.
"""

from __future__ import annotations

from typing import Any, cast

from wingman_core.domain.git import RepoPath
from wingman_core.testing.fixtures import default_fixture_root
from wingman_day1.domain.locks import InputPath, Lock
from wingman_day1.domain.logical_pools import LogicalPool, logical_key, logical_pools, own_zone
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.node_types import ZONE_LABEL
from wingman_day1.domain.nodepool_names import entry_key, with_names
from wingman_day1.domain.nodepool_names import input_problems as name_problems
from wingman_day1.domain.template import FieldType, TemplateField
from wingman_day1.domain.value_drift import value_drift
from wingman_day1.domain.zone_inputs import input_problems as zone_problems
from wingman_day1.domain.zone_inputs import spread
from wingman_day1.domain.zone_labels import edit_problems as label_edit_problems
from wingman_day1.domain.zone_labels import with_zone_labels, zone_labels_missing
from wingman_day1.domain.zone_selectors import (
    GUIDE,
    edit_problems,
    flavor_problems,
    form_schema,
    input_problems,
    rendered_problems,
)

HP = "hp-gen11-site1-64c"
ZONES = ("az1", "az2", "az3")
KUBELET = [{"name": "worker-kubeletconfig-reserved"}]
MC_FILES = default_fixture_root() / "gitops-day1" / "platform-config" / "mc-files"
CATALOG = MachineConfigCatalog.from_files(
    RepoPath(f"mc-files/{p.relative_to(MC_FILES).as_posix()}")
    for p in MC_FILES.rglob("*")
    if p.is_file()
)


def by_label(*replicas: int, infra_env: str = HP, **more: Any) -> dict[str, Any]:
    zones = [
        {"infra_env": infra_env, "zone": z, "replicas": r}
        for z, r in zip(ZONES, replicas, strict=False)
    ]
    return {"node_type": infra_env, "zones": zones, "configs": KUBELET, **more}


def inputs(*pools: dict[str, Any]) -> dict[str, Any]:
    return {"nodepools": list(pools)}


def ready(*pools: dict[str, Any]) -> list[dict[str, Any]]:
    """The render's nodepools, as ``render_new_file`` prepares them."""
    found = with_names(with_zone_labels(spread(inputs(*pools))))
    return cast("list[dict[str, Any]]", found["nodepools"])


def test_each_zone_is_a_nodepool_on_the_infra_env_selecting_its_zone_and_named_after_it() -> None:
    assert ready(by_label(2, 0, 1, name_suffix="gpu", node_labels={"tier": "gpu"})) == [
        {
            "infra_env": HP,
            "configs": KUBELET,
            "replicas": r,
            "match_agent_labels": {ZONE_LABEL: z},
            "node_labels": {"tier": "gpu", ZONE_LABEL: z},
            "nodepool_name": f"{HP}-{z}-gpu",
        }
        for z, r in zip(ZONES, (2, 0, 1), strict=True)
        if r  # a zone at 0 writes no NodePool (ADR-0075)
    ]
    assert [p["nodepool_name"] for p in ready(by_label(1, 1))] == [f"{HP}-az1", f"{HP}-az2"]


def test_a_zone_by_label_needs_the_setting_and_one_infra_env_off_the_convention() -> None:
    assert input_problems(inputs(by_label(1, 1, 1)), enabled=True) == []
    assert input_problems(inputs(by_label(1, 1, 1)), enabled=False) == [
        "nodepools[0].zones: a zone by Agent label needs DAY1_ZONE_LABEL_SPLIT (off here): a node "
        "type off the naming convention is one NodePool on its InfraEnv"
    ]
    mixed = by_label(1, 1)
    mixed["zones"][1] = {"infra_env": "dell-r660-site1-128c-1024gb-5tb", "replicas": 1}
    assert input_problems(inputs(mixed), enabled=True) == [
        "nodepools[0].zones: every zone gives its zone, or none does",
        "nodepools[0].zones: zones by Agent label share their one InfraEnv",
    ]
    named = by_label(1, infra_env="r760-mtl-az1")
    assert input_problems(inputs(named), enabled=True) == [
        "nodepools[0].zones: r760-mtl-az1 names its zone; a zone label splits only an InfraEnv off "
        "the naming convention"
    ]
    unzoned = by_label(1, infra_env="c300-mtl")
    assert input_problems(inputs(unzoned), enabled=True) == [
        "nodepools[0].zones: c300-mtl has no zone (its servers can't be zoned); a zone label "
        "splits only an InfraEnv off the naming convention"
    ]


def test_a_zone_is_a_name_part_given_once_and_the_selector_is_never_sent() -> None:
    pool = by_label(1, 1, 1)
    pool["zones"][1]["zone"] = "Zone_B"
    pool["zones"][2]["zone"] = "az1"
    pool["match_agent_labels"] = {ZONE_LABEL: "az1"}
    assert input_problems(inputs(pool), enabled=True) == [
        "nodepools[0].match_agent_labels: Wingman's, each zone's topology.kubernetes.io/zone "
        "(ADR-0073); leave it out",
        "nodepools[0].zones[1].zone: 'Zone_B' must be lowercase letters, digits and '-', starting "
        "and ending with a letter or digit, at most 63: it ends a NodePool's name",
        "nodepools[0].zones: zone az1 listed twice",
    ]


def test_the_zone_inputs_and_names_rules_hold_on_a_split() -> None:
    assert zone_problems(inputs(by_label(0, 0, 0))) == [
        "nodepools: every nodepool is at 0 nodes; a row at 0 writes no NodePool, and a cluster "
        "needs one node at least"
    ]
    assert zone_problems(inputs(by_label(1, 1, 1))) == [], "one InfraEnv in every zone is no twice"
    long = by_label(1, name_suffix="x" * 41)
    assert [p.split(": ")[0] for p in name_problems(inputs(long))] == ["nodepools[0].name_suffix"]
    assert "64" in name_problems(inputs(long))[0], f"{HP}-az1-x… is 64 characters"
    clash = [by_label(1, 1), {"infra_env": HP, "name_suffix": "az1"}]
    assert name_problems(inputs(*clash)) == [
        f"nodepools[1].name_suffix: NodePool {HP}-az1 is nodepools[0]'s already; nodepools on one "
        "InfraEnv need different suffixes, and at most one may have none"
    ]


def test_a_template_that_does_not_write_the_selector_refuses_the_create() -> None:
    asked = {"nodepools": ready(by_label(1, 1))}
    written = {
        "nodepool": [
            {"infraEnvName": HP, "matchAgentLabels": {ZONE_LABEL: "az1"}},
            {"infraEnvName": HP},
        ]
    }
    assert rendered_problems(asked, written) == [
        f"nodepool[1].matchAgentLabels: the template wrote no {ZONE_LABEL}: az2; the specs "
        "project's cluster-template.j2 must render match_agent_labels as matchAgentLabels, and the "
        f"hostedclusters-setup chart must render it (patch 0003, {GUIDE})"
    ]


def test_a_flavor_never_presets_the_selector_and_the_form_never_offers_it() -> None:
    assert flavor_problems(inputs({"match_agent_labels": {ZONE_LABEL: "az1"}})) == [
        "nodepools[0].match_agent_labels: each zone's NodePool's own, which Wingman writes at "
        "create; a flavor does not set it"
    ]
    fields = (
        TemplateField("infra_env", FieldType.STRING, True, None),
        TemplateField("match_agent_labels", FieldType.OBJECT, False, None),
    )
    schema = [TemplateField("nodepools", FieldType.LIST, True, None, fields=fields)]
    assert [f.name for f in form_schema(schema)[0].fields] == ["infra_env"]


def entry(zone: str | None, name: str | None = None, **more: Any) -> dict[str, Any]:
    found: dict[str, Any] = {"infraEnvName": HP, "replicas": 1, **more}
    if zone is not None:
        found["matchAgentLabels"] = {ZONE_LABEL: zone}
        found["nodeLabels"] = {ZONE_LABEL: zone}
    if name is not None:
        found["name"] = name
    return found


def test_an_edit_keeps_an_existing_selector_and_names_a_new_split_nodepool_after_its_zone() -> None:
    old = {"nodepool": [entry("az1", f"{HP}-az1")]}

    def key(index: int, found: Any) -> str:
        return entry_key(index, found, "prod-x-site1")

    moved = {"nodepool": [entry("az2", f"{HP}-az1")]}
    assert edit_problems(old, moved, key=key) == [
        "nodepool[0].matchAgentLabels: an existing NodePool keeps its Agent selector; another "
        "would move it to other Agents (ADR-0073): add a NodePool instead"
    ]
    added = {"nodepool": [*old["nodepool"], entry("az2", f"{HP}-b"), entry("az3", f"{HP}-az3-b")]}
    assert edit_problems(old, added, key=key) == [
        f"nodepool[1].name: a new NodePool that selects zone az2 is named {HP}-az2 or "
        f"{HP}-az2-<suffix> (ADR-0073)"
    ]
    unlabelled = {"nodepool": [*old["nodepool"], {**entry("az2", f"{HP}-az2"), "nodeLabels": {}}]}
    assert label_edit_problems(old, unlabelled) == [
        f"nodepool[1].nodeLabels: a new NodePool labels its Nodes with its zone (ADR-0072): write "
        f"{ZONE_LABEL}: az2 in its nodeLabels (the zone its Agent selector takes)"
    ]


def test_a_split_file_is_one_logical_nodepool_per_suffix_never_with_an_unzoned_one() -> None:
    pools = [
        *(entry(z, f"{HP}-{z}") for z in ZONES),
        *(entry(z, f"{HP}-{z}-gpu") for z in ZONES[:2]),
        entry(None, HP),
        entry(None, f"{HP}-b"),
    ]
    assert logical_key(pools[3]) == (HP, "gpu")
    assert own_zone(pools[0]) == "az1"
    assert own_zone({"infraEnvName": HP, "nodeLabels": {ZONE_LABEL: "az2"}}) == "az2"
    assert logical_pools(pools) == (
        LogicalPool(HP, "", (0, 1, 2)),
        LogicalPool(HP, "gpu", (3, 4)),
        LogicalPool(HP, "", (5,)),
        LogicalPool(HP, "b", (6,)),
    )


def test_a_split_cluster_holding_its_flavor_has_no_drift_and_one_zone_off_is_its_line() -> None:
    pools = [entry(z, f"{HP}-{z}", configs=KUBELET, replicas=2) for z in ZONES]
    locks = [
        Lock(InputPath.parse("nodepools[0].configs"), KUBELET),
        Lock(InputPath.parse("nodepools[0].replicas"), 2),
        Lock(InputPath.parse("nodepools[0].node_labels"), {}),
    ]

    def drift(found: list[dict[str, Any]]) -> list[tuple[str, str | None]]:
        return [
            (str(d.file_key), d.nodepool.name if d.nodepool else None)
            for d in value_drift(
                locks,
                {"nodepool": found},
                cluster_name="prod-x-site1",
                catalog=CATALOG,
                flavor_nodepools=1,
            )
        ]

    assert drift(pools) == [], "one position, three zones, the zone label never a flavor's"
    pools[1]["replicas"] = 3
    assert drift(pools) == [], "replicas are never a flavor's (ADR-0040's 2026-12-03 amendment)"
    pools[1]["configs"] = []
    assert drift(pools) == [("nodepool[1].configs", f"{HP}-az2")]
    assert zone_labels_missing({"nodepool": pools}, cluster_name="prod-x-site1") == ()
