"""A site's zones and an MCE's node types from the day1 repo (ADR-0072's 2026-12-02 amendment)."""

from __future__ import annotations

from collections.abc import Sequence

import pytest

from wingman_day1.domain.node_types import NodeType, Zone, infra_env_name, is_node_type, is_zone
from wingman_day1.domain.site_zones import (
    DEFAULT_ZONES,
    SETTING,
    SiteZone,
    in_zone_order,
    parse_zones,
    repo_node_types,
    site_zones,
    zones_problems,
)

SITE = "site1"
LEGACY = "dell-r660-site1-128c-1024gb-5tb"


def zones(
    *,
    hubs: Sequence[str] = (),
    kv_clusters: Sequence[str] = (),
    infra_envs: Sequence[str] = (),
    defaults: Sequence[str] = (),
) -> list[str]:
    found = site_zones(
        SITE, hubs=hubs, kv_clusters=kv_clusters, infra_envs=infra_envs, defaults=defaults
    )
    return [z.zone for z in found]


def test_a_seed_per_zone_names_the_sites_zones() -> None:
    """AD17: one seed per zone, ``ocp4-<lc>-seed-<site>-<zone>-<id>``; a Customer MCE names none."""
    hubs = ["ocp4-prod-mce-site1-a", "ocp4-prod-seed-site1-az2-a", "ocp4-prod-seed-site1-az1-a"]
    assert zones(hubs=hubs) == ["az1", "az2"]


def test_the_deployed_seed_shape_names_its_zone_too_and_one_without_a_zone_none() -> None:
    assert zones(hubs=["ocp4-seed-site1-az3"]) == ["az3"]
    assert zones(hubs=["ocp4-prod-mce-seed-site1-a"]) == []


def test_kv_clusters_and_convention_infra_envs_name_zones() -> None:
    kv = ["ocp4-prod-kv-site1-az1-a", "ocp4-kubevirt-site1-az2"]
    assert zones(kv_clusters=kv, infra_envs=["c200-mtl-az4", LEGACY]) == ["az1", "az2", "az4"]


def test_a_zone_off_the_convention_names_no_zone() -> None:
    """An InfraEnv ``<node type>-<zone>`` needs ``az<n>``: a seed's ``zone-a`` could name none."""
    assert zones(hubs=["ocp4-prod-seed-site1-zonea-a"]) == []


def test_names_with_the_networks_site_prefix_name_zones_too() -> None:
    found = site_zones(
        SITE,
        hubs=["ocp4-prod-seed-fsite1-az1-a"],
        kv_clusters=["ocp4-prod-kv-fsite1-az2-a"],
        infra_envs=(),
        defaults=(),
        prefix="f",
    )
    assert [z.zone for z in found] == ["az1", "az2"]


def test_the_default_zones_are_the_floor_and_the_repo_adds_to_them() -> None:
    """The lab's site has one seed, in az1: the site still has the architecture's three AZs."""
    found = site_zones(
        SITE,
        hubs=["ocp4-prod-seed-site1-az1-a", "ocp4-prod-seed-site1-az10-a"],
        kv_clusters=(),
        infra_envs=(),
        defaults=DEFAULT_ZONES,
    )
    assert found == (
        SiteZone("az1", ("seed ocp4-prod-seed-site1-az1-a", SETTING)),
        SiteZone("az2", (SETTING,)),
        SiteZone("az3", (SETTING,)),
        SiteZone("az10", ("seed ocp4-prod-seed-site1-az10-a",)),
    )


def test_without_default_zones_the_repo_alone_names_them() -> None:
    assert zones(defaults=()) == []
    assert zones(infra_envs=["r760-mtl-az2"], defaults=()) == ["az2"]


def test_zones_are_in_natural_order() -> None:
    assert in_zone_order(["az10", "az2", "az1"]) == ["az1", "az2", "az10"]


def test_a_convention_node_type_is_spread_over_the_sites_zones_none_confirmed() -> None:
    """Each zone's InfraEnv is the convention's ``<node type>-<zone>``, not seen on the MCE."""
    assert repo_node_types(["c200-kv2-az1", "c200-kv2-az3"], DEFAULT_ZONES) == (
        NodeType(
            "c200-kv2",
            (
                Zone("az1", "c200-kv2-az1", confirmed=False),
                Zone("az2", "c200-kv2-az2", confirmed=False),
                Zone("az3", "c200-kv2-az3", confirmed=False),
            ),
        ),
    )


def test_an_infra_env_off_the_convention_is_its_own_node_type_in_one_unnamed_zone() -> None:
    types = repo_node_types([LEGACY, "c220-mtl-az1", LEGACY], ("az1",))
    assert types == (
        NodeType("c220-mtl", (Zone("az1", "c220-mtl-az1", confirmed=False),)),
        NodeType(LEGACY, (Zone(None, LEGACY, confirmed=False),)),
    )


def test_an_unzoned_infra_env_gives_its_node_type_spread_and_a_zone_none_first() -> None:
    """``c300-mtl`` (037e7a8): the zones always, and a row for it above them (the user,
    2026-12-17); an unzoned KubeVirt one only its node type: no VM can be made for it."""
    unzoned = Zone(None, "c300-mtl", confirmed=False)
    spread = tuple(Zone(z, f"c300-mtl-{z}", confirmed=False) for z in DEFAULT_ZONES)
    assert repo_node_types(["c300-mtl"], DEFAULT_ZONES) == (
        NodeType("c300-mtl", (unzoned, *spread)),
    )
    assert repo_node_types(["c300-mtl-az2", "c300-mtl"], DEFAULT_ZONES) == (
        NodeType("c300-mtl", (unzoned, *spread)),
    )
    assert repo_node_types(["c300-mtl", "c300-mtl-az2"], ()) == (
        NodeType("c300-mtl", (unzoned, Zone("az2", "c300-mtl-az2", confirmed=False))),
    )
    assert repo_node_types(["c300-kv32"], ("az1",)) == (
        NodeType("c300-kv32", (Zone("az1", "c300-kv32-az1", confirmed=False),)),
    )
    assert zones(infra_envs=["c300-mtl"], defaults=()) == [], "it shows no zone of the site"


def test_without_zones_a_convention_infra_env_is_its_own_zone() -> None:
    assert repo_node_types(["c200-mtl-az2"], ()) == (
        NodeType("c200-mtl", (Zone("az2", "c200-mtl-az2", confirmed=False),)),
    )


def test_the_setting_is_comma_separated_and_checked() -> None:
    assert parse_zones(" az1, ,az2 ") == ("az1", "az2")
    assert parse_zones("") == ()
    assert zones_problems(("az1", "az2", "az3")) == []
    assert zones_problems(("az1", "zone-b", "az1")) == [
        "'zone-b' is not a zone of the convention (az<n>)",
        "'az1' is given twice",
    ]


@pytest.mark.parametrize(
    ("name", "node_type"),
    [("c200-kv2", True), ("c220-mtl", True), ("c200n-mtl", True), ("c200-kv2-az1", False)],
)
def test_the_node_type_grammar_is_the_infra_env_grammar_without_its_zone(
    name: str, node_type: bool
) -> None:
    assert is_node_type(name) is node_type
    assert not is_node_type(LEGACY)
    assert is_zone("az12") and not is_zone("az0") and not is_zone("a1")
    assert infra_env_name("c200-kv2", "az3") == "c200-kv2-az3"
