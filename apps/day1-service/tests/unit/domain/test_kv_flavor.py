"""A new KV cluster from the KV clusters' flavor (ADR-0069's 2026-12-19 amendment, ADR-0075).

The flavor gives what it declares, the seed its pool and the dialog the
workers; the model (the newest KV cluster) only what the flavor does not
declare, even when it follows the flavor itself.
"""

from __future__ import annotations

from typing import Any

from wingman_day1.domain.kv_create import KvModel, KvPool
from wingman_day1.domain.kv_flavor import (
    KvSources,
    declared_parts,
    flavor_node_type,
    kv_flavor_inputs,
    kv_owner,
    kv_sources,
    node_type_pool,
    shape_problems,
)
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.specs import ClusterSpec, validate_spec

SEED = "ocp4-prod-seed-five-az1-a"
KV_POOL: dict[str, Any] = {
    "name_suffix": "hypervisors",
    "node_type": "c200-mtl",
    "replicas": 2,  # an older preset: the dialog's workers win (a flavor sets no replicas)
    "configs": [
        {"name": "nm-conf", "hardware": "generic"},
        {"name": "kubevirt-worker-tuning"},
    ],
    "node_labels": {"redbull.io/role": "hypervisor"},
    "scale_down_policy": "fewest-pods",
}


def flavor(*pools: dict[str, Any], locked: tuple[str, ...] = (), **values: Any) -> ClusterSpec:
    return validate_spec(
        {
            "metadata": {"name": "kv", "version": "2.0.0"},
            "spec": {
                "day1": {
                    "locked_paths": list(locked),
                    "values": {**values, "nodepools": list(pools)},
                },
                "day2": {
                    "addons": [{"team": "redbull", "name": "cluster-roles", "version": "main"}]
                },
            },
        }
    )


def model(*, flavor_name: str | None = None) -> KvModel:
    """The newest KV cluster, its own configs and tuning; imported into ``flavor_name``."""
    return KvModel(
        ClusterRef("five", SEED, "ocp4-prod-kv-five-az1-b"),
        {"merkaz": "1000", "anaf": "10", "mador": "1"},
        ("chrony", "nm-conf-prod-kv-five-az1-b-r760"),
        "kv-tuned",
        ("r760-mtl-az1",),
        flavor_name,
        "1.0.0" if flavor_name else None,
    )


def test_the_flavor_gives_its_nodepools_configuration_and_the_seed_the_pool() -> None:
    spec = flavor(KV_POOL, locked=("nodepools[*].configs",))
    inputs = kv_flavor_inputs(
        spec,
        KvPool("c200-mtl-az1", 5, "az1"),
        owner={"merkaz": "1000", "anaf": "10", "mador": "1"},
        model=model(flavor_name="kv"),  # imported: the flavor still decides
        model_cluster="prod-kv-five-az1-b",
    )
    assert inputs == {
        "owner_merkaz": "1000",
        "owner_anaf": "10",
        "owner_mador": "1",
        "nodepools": [
            {
                "name_suffix": "hypervisors",
                "configs": [
                    {"name": "nm-conf", "hardware": "generic"},
                    {"name": "kubevirt-worker-tuning"},
                ],
                "node_labels": {"redbull.io/role": "hypervisor"},  # the zone's label is Wingman's
                "scale_down_policy": "fewest-pods",
                "infra_env": "c200-mtl-az1",
                "replicas": 5,  # the dialog's
                # no tuning: the flavor declares none, so the model's kv-tuned is copied
                "tuning_config": "kv-tuned",
            }
        ],
    }


def test_what_the_flavor_does_not_declare_is_the_models_and_said_so() -> None:
    bare = flavor({"name_suffix": "hypervisors"})
    inputs = kv_flavor_inputs(
        bare,
        KvPool("r760-mtl-az1", 3, "az1"),
        owner={},
        model=model(),
        model_cluster="prod-kv-five-az1-b",
    )
    assert inputs["nodepools"] == [
        {
            "name_suffix": "hypervisors",
            "infra_env": "r760-mtl-az1",
            "replicas": 3,
            "configs": [{"name": "chrony"}, {"name": "nm-conf", "hardware": "r760"}],
            "tuning_config": "kv-tuned",
        }
    ]
    assert kv_sources(bare, model(), owner="model", infra_env="r760-mtl-az1", prefill=None) == (
        KvSources(owner="model", configs="model", tuning="model", infra_env="seed")
    )
    tuned = {**KV_POOL, "tuning_config": ["kv-tuned"]}
    declared = flavor(tuned, locked=("nodepools[*].tuning_config",))
    assert kv_sources(
        declared, model(), owner="flavor", infra_env="c200-mtl-az1", prefill="c200-mtl-az1"
    ) == (KvSources(owner="flavor", configs="flavor", tuning="flavor", infra_env="flavor"))
    # Without the flavor, the model's own (ADR-0069 §1); without a model, nothing
    assert kv_sources(None, model(), owner="model", infra_env=None, prefill=None).configs == "model"
    assert kv_sources(None, None, owner="request", infra_env=None, prefill=None) == KvSources()


def test_the_flavors_owner_numbers_are_never_replaced() -> None:
    spec = flavor(KV_POOL, owner_merkaz="2000")
    assert kv_owner(spec, model(), {}) == ({"merkaz": "2000", "anaf": "10", "mador": "1"}, "model")
    whole = flavor(KV_POOL, owner_merkaz="2000", owner_anaf=20, owner_mador="2")
    assert kv_owner(whole, None, {"merkaz": "9"}) == (
        {"merkaz": "2000", "anaf": "20", "mador": "2"},
        "flavor",
    )
    # No flavor and no model: the request's
    assert kv_owner(None, None, {"merkaz": "9"}) == ({"merkaz": "9"}, "request")


def test_the_node_type_pre_fills_the_zones_bare_metal_pool_only() -> None:
    spec = flavor(KV_POOL)
    assert flavor_node_type(spec) == "c200-mtl"
    assert node_type_pool("c200-mtl", "az1") == "c200-mtl-az1"
    assert node_type_pool("c200-kv2", "az1") is None  # a VM pool: no KV cluster draws from it
    assert node_type_pool("c200-mtl", None) is None
    assert node_type_pool(None, "az1") is None
    assert flavor_node_type(flavor({"name_suffix": "hypervisors"})) is None


def test_a_kv_cluster_has_one_nodepool_so_a_flavor_with_more_makes_none() -> None:
    assert shape_problems(flavor(KV_POOL)) == []
    assert shape_problems(flavor()) == []  # no nodepool: the seed's pool alone
    two = flavor(KV_POOL, {"name_suffix": "spare"})
    assert shape_problems(two) == [
        "flavor kv declares 2 nodepools (hypervisors, spare); a KV cluster has one NodePool "
        "(ADR-0069's 2026-12-19 amendment)"
    ]


def test_the_dialog_names_what_the_flavor_declares() -> None:
    tuned = {**KV_POOL, "tuning_config": ["kv-tuned"]}
    spec = flavor(tuned, locked=("nodepools[*].tuning_config",), owner_merkaz="1000")
    assert declared_parts(spec) == [
        "owner",
        "configs",
        "node labels",
        "tuning",
        "scale-down policy",
        "NodePool name",
        "node type",
        "add-ons",
    ]
