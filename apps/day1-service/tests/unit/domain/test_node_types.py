"""Node types: an InfraEnv without its zone, the zone from the hub's label or name (ADR-0072)."""

from __future__ import annotations

import pytest

from wingman_day1.domain.infra_env_pools import InfraEnvObservation
from wingman_day1.domain.kv_clusters import ZONE_LABEL
from wingman_day1.domain.node_types import (
    InfraEnvName,
    NodeType,
    Placed,
    Zone,
    is_unzoned,
    node_type_of,
    node_types,
    parse,
    split,
    zone_of,
)

LEGACY = "dell-r660-site1-128c-1024gb-5tb"


@pytest.mark.parametrize(
    ("name", "parsed"),
    [
        ("r760-mtl-az1", InfraEnvName("r760", "mtl", "az1")),
        ("c200-kv32-az2", InfraEnvName("c200", "kv32", "az2")),
        ("c200n-mtl-az12", InfraEnvName("c200n", "mtl", "az12")),
        ("c300-mtl", InfraEnvName("c300", "mtl", None)),
        ("c300n-mtl", InfraEnvName("c300n", "mtl", None)),
        ("c300-kv32", InfraEnvName("c300", "kv32", None)),
        (LEGACY, None),
        ("r760-gpu-az1", None),
        ("c200-kv32-", None),
        ("c200-kv32-az01", None),
        ("R760-mtl-az1", None),
        ("760-mtl-az1", None),
        ("c200-kv0-az1", None),
        ("c200-kv032-az1", None),
        ("c200-mtl-zone1", None),
        ("c200-mtl-az0", None),
        ("c200-mtl-a1", None),
    ],
)
def test_the_convention_is_flavor_size_zone_exactly(name: str, parsed: InfraEnvName | None) -> None:
    """The workflows' grammar: a flavor from a letter, a positive vCPU count, a zone ``az<n>``
    or none (an unzoned InfraEnv, workflows 037e7a8)."""
    assert parse(name) == parsed


def test_an_unzoned_infra_env_names_its_node_type_and_no_zone() -> None:
    """Servers that can't be zoned: ``<flavor>-<size>``, no zone from its name or its Agents."""
    assert split("c300-mtl") == Placed("c300-mtl", None)
    assert is_unzoned("c300-mtl") and is_unzoned("c300-kv32")
    assert not is_unzoned("c300-mtl-az1") and not is_unzoned(LEGACY)
    assert zone_of("c300-mtl", {"redbull.io/flavor": "c300"}) is None


def test_an_unzoned_infra_env_is_its_node_types_zone_none_first() -> None:
    """The user, 2026-12-17: one more row above the zones; an unzoned KubeVirt one, none."""
    assert node_types([InfraEnvObservation("c300-mtl")]) == (
        NodeType("c300-mtl", (Zone(None, "c300-mtl"),)),
    )
    found = node_types(
        InfraEnvObservation(name)
        for name in ("c300-mtl-az1", "c300-mtl", "c300-kv32", "c300-kv32-az1")
    )
    assert found == (
        NodeType("c300-kv32", (Zone("az1", "c300-kv32-az1"),)),
        NodeType("c300-mtl", (Zone(None, "c300-mtl"), Zone("az1", "c300-mtl-az1"))),
    )


def test_a_variant_letter_is_another_node_type_and_a_name_off_the_grammar_is_its_own() -> None:
    assert split("c200n-mtl-az1") == Placed("c200n-mtl", "az1")
    assert split("c200-mtl-zone-a") == Placed("c200-mtl-zone-a", None)


def test_the_node_type_is_the_name_without_its_zone() -> None:
    assert split("r760-mtl-az1") == Placed("r760-mtl", "az1")
    assert node_type_of("c200-kv32-az2") == "c200-kv32"


def test_a_name_off_the_convention_is_its_own_node_type_in_an_unnamed_zone() -> None:
    assert split(LEGACY) == Placed(LEGACY, None)


def test_the_zone_is_the_hubs_label_else_the_names() -> None:
    assert zone_of("r760-mtl-az1") == "az1"
    assert zone_of("r760-mtl-az1", {ZONE_LABEL: "az1"}) == "az1"
    assert zone_of(LEGACY, {ZONE_LABEL: "az2"}) == "az2", "the label names a legacy InfraEnv's zone"
    assert zone_of(LEGACY, {"redbull.io/flavor": "dell"}) is None
    assert zone_of("r760-mtl-az1", {ZONE_LABEL: ""}) == "az1", "an empty label names nothing"


def test_an_mces_infra_envs_make_node_types_each_with_its_zones_in_order() -> None:
    found = node_types(
        [
            InfraEnvObservation("r760-mtl-az10"),
            InfraEnvObservation("r760-mtl-az2", {ZONE_LABEL: "az2"}),
            InfraEnvObservation("r760-mtl-az1"),
            InfraEnvObservation(LEGACY, {ZONE_LABEL: "az1"}),
            InfraEnvObservation("g12-mtl-az1"),
        ]
    )
    assert found == (
        NodeType(LEGACY, (Zone("az1", LEGACY),)),
        NodeType("g12-mtl", (Zone("az1", "g12-mtl-az1"),)),
        NodeType(
            "r760-mtl",
            (
                Zone("az1", "r760-mtl-az1"),
                Zone("az2", "r760-mtl-az2"),
                Zone("az10", "r760-mtl-az10"),
            ),
        ),
    )


def test_no_infra_envs_make_no_node_types() -> None:
    assert node_types([]) == ()
