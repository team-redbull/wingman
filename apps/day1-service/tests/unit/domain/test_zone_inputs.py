"""A logical nodepool at create: node types, one config, a NodePool per row above 0 (ADR-0075)."""

from __future__ import annotations

from typing import Any, cast

from wingman_day1.domain.nodepool_names import input_problems as name_problems
from wingman_day1.domain.nodepool_names import with_names
from wingman_day1.domain.zone_inputs import (
    flavor_problems,
    input_problems,
    spread,
    zone_infra_envs,
    zone_replicas,
)

AZ = ["r760-mtl-az1", "r760-mtl-az2", "r760-mtl-az3"]
CONFIGS = [{"name": "worker-kubeletconfig-reserved"}]


def logical(*replicas: int | None, node_type: str = "r760-mtl", **more: Any) -> dict[str, Any]:
    zones = [
        {"infra_env": name} if count is None else {"infra_env": name, "replicas": count}
        for name, count in zip(AZ, replicas, strict=False)
    ]
    return {"node_type": node_type, "zones": zones, "configs": CONFIGS, **more}


def inputs(*pools: dict[str, Any]) -> dict[str, Any]:
    return {"nodepools": list(pools)}


def test_a_logical_nodepool_is_one_physical_nodepool_per_row_above_0_with_the_same_config() -> None:
    spread_out = spread(inputs(logical(2, 0, 1, name_suffix="gpu", replicas=5)))
    assert spread_out["nodepools"] == [
        {"configs": CONFIGS, "name_suffix": "gpu", "replicas": 2, "infra_env": AZ[0]},
        {"configs": CONFIGS, "name_suffix": "gpu", "replicas": 1, "infra_env": AZ[2]},
    ], "a row at 0 writes no NodePool (ADR-0075)"
    named = cast("list[dict[str, Any]]", with_names(spread_out)["nodepools"])
    assert [p["nodepool_name"] for p in named] == [f"{AZ[0]}-gpu", f"{AZ[2]}-gpu"]


def test_a_logical_nodepool_spans_node_types_each_row_its_own_nodepool() -> None:
    pool = logical(2, 1, name_suffix="primary")
    pool["zones"] += [
        {"infra_env": "c203-mtl-az1", "replicas": 1},
        {"infra_env": "c203-mtl-az2", "replicas": 0},
    ]
    assert input_problems(inputs(pool)) == []
    named = cast("list[dict[str, Any]]", with_names(spread(inputs(pool)))["nodepools"])
    assert [(p["infra_env"], p["nodepool_name"], p["replicas"]) for p in named] == [
        (AZ[0], f"{AZ[0]}-primary", 2),
        (AZ[1], f"{AZ[1]}-primary", 1),
        ("c203-mtl-az1", "c203-mtl-az1-primary", 1),
    ]
    assert all(p["configs"] == CONFIGS for p in named), "one configuration"


def test_a_physical_nodepool_at_0_writes_nothing_and_one_without_replicas_stays() -> None:
    pools = spread(inputs({"infra_env": AZ[0], "replicas": 0}, {"infra_env": AZ[1]}))["nodepools"]
    assert pools == [{"infra_env": AZ[1]}]


def test_a_zone_without_replicas_takes_the_nodepools_and_a_physical_one_drops_its_node_type() -> (
    None
):
    spread_out = spread(
        inputs(logical(None, 4, replicas=3), {"infra_env": AZ[0], "node_type": "x"})
    )
    pools = cast("list[dict[str, Any]]", spread_out["nodepools"])
    assert [(p["infra_env"], p.get("replicas")) for p in pools] == [
        (AZ[0], 3),
        (AZ[1], 4),
        (AZ[0], None),
    ]
    assert "node_type" not in pools[2]
    assert zone_replicas(logical(None, 4, replicas=3)) == [3, 4]
    assert zone_infra_envs(logical(1, 1)) == AZ[:2]
    assert zone_infra_envs({"infra_env": AZ[0]}) is None


def test_good_zones_pass() -> None:
    assert input_problems(inputs(logical(2, 0, 2))) == []
    assert input_problems(inputs({"infra_env": AZ[0], "node_type": "r760-mtl"})) == []


def test_zones_twice_or_bad_are_refused_at_their_place() -> None:
    pool = logical(2, 2, 2)
    pool["zones"][1] = {"infra_env": "r650-mtl-az2", "replicas": -1}
    pool["zones"][2] = {"infra_env": AZ[0], "replicas": 1, "extra": True}
    assert input_problems(inputs(pool)) == [
        "nodepools[0].zones[1].replicas: must be a whole number of at least 0",
        "nodepools[0].zones[2]: has extra; a zone gives only infra_env, replicas and its zone",
        "nodepools[0].zones: r760-mtl-az1 listed twice",
    ]


def test_a_nodepool_may_be_0_everywhere_but_the_cluster_needs_a_node() -> None:
    assert input_problems(inputs(logical(0, 0, 0), logical(1, name_suffix="b"))) == []
    assert spread(inputs(logical(0, 0, 0)))["nodepools"] == [], "it writes no NodePool"
    nothing = (
        "nodepools: every nodepool is at 0 nodes; a row at 0 writes no NodePool, and a cluster "
        "needs one node at least"
    )
    assert input_problems(inputs(logical(0, 0, 0), {"infra_env": AZ[0], "replicas": 0})) == [
        nothing
    ]
    assert input_problems(inputs(logical(0, 0, 0), {"infra_env": AZ[0]})) == [], "the template's"
    assert input_problems(inputs({"node_type": "r760-mtl", "zones": []})) == [
        "nodepools[0].zones: a nodepool spread over zones needs one at least"
    ]


def test_a_logical_nodepool_names_no_infraenv_of_its_own_and_draws_from_its_zones_only() -> None:
    pool = logical(1, infra_env=AZ[0], additional_infra_envs=["g12-mtl-az1"])
    assert input_problems(inputs(pool)) == [
        "nodepools[0].infra_env: a nodepool spread over zones names each zone's InfraEnv in "
        "zones, not infra_env",
        "nodepools[0].additional_infra_envs: a nodepool spread over zones draws from its zones "
        "only",
    ]


def test_a_node_type_needs_its_zones_or_an_infraenv_of_it() -> None:
    assert input_problems(inputs({"node_type": "r760-mtl"})) == [
        "nodepools[0].zones: node type r760-mtl needs its zones, one InfraEnv each "
        "(zones: [{infra_env, replicas}])"
    ]
    assert input_problems(inputs({"node_type": "r760-mtl", "infra_env": "g12-mtl-az1"})) == [
        "nodepools[0].infra_env: g12-mtl-az1 is node type g12-mtl, not r760-mtl"
    ]


def test_each_zones_nodepool_is_named_and_a_clash_across_nodepools_is_found() -> None:
    clash = inputs(logical(1, 1, 1), {"infra_env": AZ[1], "replicas": 1})
    assert name_problems(clash) == [
        "nodepools[1].name_suffix: NodePool r760-mtl-az2 is nodepools[0]'s already; nodepools on "
        "one InfraEnv need different suffixes, and at most one may have none"
    ]
    assert name_problems(inputs(logical(1, 1, 1), logical(1, 1, 1, name_suffix="b"))) == []
    whole = name_problems(inputs(logical(1, nodepool_name="x")))
    assert whole == [
        "nodepools[0].nodepool_name: a nodepool spread over zones is named per zone from its "
        "name_suffix"
    ]
    (long,) = name_problems(inputs(logical(1, name_suffix="x" * 60)))
    assert long.startswith("nodepools[0].name_suffix: NodePool name") and long.endswith(
        "is longer than 63 characters"
    )


def test_a_flavor_presets_a_node_type_never_zones_nor_an_infraenv_beside_it() -> None:
    assert flavor_problems(inputs({"node_type": "r760-mtl"})) == []
    assert flavor_problems(
        inputs(
            {"node_type": "r760-mtl-az1"},
            {"node_type": "R760", "zones": []},
            {"node_type": "g12-mtl", "infra_env": "g12-mtl-az1"},
        )
    ) == [
        "nodepools[0].node_type: r760-mtl-az1 is an InfraEnv, node type r760-mtl in one zone; "
        "preset the node type",
        "nodepools[1].zones: a flavor presets the node type; its zones are the MCE's, given at "
        "create",
        "nodepools[1].node_type: node type 'R760' must be lowercase letters, digits and '-', "
        "starting and ending with a letter or digit",
        "nodepools[2].infra_env: a nodepool presets a node type or an InfraEnv, not both",
    ]


def test_the_node_types_unzoned_infra_env_is_a_nodepool_only_when_it_gets_nodes() -> None:
    """ADR-0072, 2026-12-17: "empty nodepool should not be created"; every row since ADR-0075."""
    zones = [{"infra_env": "c300-mtl", "replicas": 0}, {"infra_env": "c300-mtl-az1", "replicas": 0}]
    zones.append({"infra_env": "c300-mtl-az2", "replicas": 2})
    pool = {"node_type": "c300-mtl", "zones": zones}
    assert input_problems(inputs(pool)) == []
    written = cast("list[dict[str, Any]]", spread(inputs(pool))["nodepools"])
    assert [(p["infra_env"], p["replicas"]) for p in written] == [("c300-mtl-az2", 2)]
    zones[0]["replicas"] = 1
    written = cast("list[dict[str, Any]]", spread(inputs(pool))["nodepools"])
    assert [p["infra_env"] for p in written] == ["c300-mtl", "c300-mtl-az2"]
