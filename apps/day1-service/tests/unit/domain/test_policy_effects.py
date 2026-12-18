"""What a policy does: the measures, growth that is refused, the swaps (ADR-0076)."""

from __future__ import annotations

from wingman_core.domain.git import RepoPath
from wingman_core.testing.fixtures import default_fixture_root
from wingman_day1.domain.cluster_file import load_values, read_values
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.policies import Measure, Policy, Replace, validate_policy
from wingman_day1.domain.policy_effects import (
    changed_pools,
    flavor_uses,
    growth_refusals,
    input_uses,
    limits_of,
    nodes_in,
    nodes_of,
    swapped,
    swaps,
)

MC_FILES = default_fixture_root() / "gitops-day1" / "platform-config" / "mc-files"
CATALOG = MachineConfigCatalog.from_files(
    RepoPath(f"mc-files/{p.relative_to(MC_FILES).as_posix()}")
    for p in MC_FILES.rglob("*")
    if p.is_file()
)


def policy(spec: object, name: str = "p") -> Policy:
    return validate_policy(
        {"apiVersion": "wingman.io/v1", "kind": "Policy", "metadata": {"name": name}, "spec": spec}
    )


def limit(maximum: int, measure: str = "cluster-nodes", name: str = "p") -> Policy:
    return policy({"limit": {"measure": measure, "max": maximum}}, name)


def replacement(spec: object) -> Replace:
    found = policy({"replace": spec}).spec.replace
    assert found is not None
    return found


CHRONY = replacement(
    {"machineConfig": {"from": "workers-chrony-configuration", "to": "worker-ntp-configuration"}}
)
GENERIC = replacement(
    {"networkConfig": {"fromHardware": ["dell", "cisco"], "toHardware": "generic"}}
)
TO_DELL = replacement({"networkConfig": {"fromHardware": ["cisco"], "toHardware": "dell"}})

FILE = """\
nodepool:
- infraEnvName: dell-r660
  replicas: 3
  configs:
  - name: nm-conf-prod-lark-site1-dell
  - name: workers-chrony-configuration
- infraEnvName: dell-r760
  replicas: 2
  configs:
  - name: nm-conf-prod-lark-site1-dell-data
  - name: worker-ntp-configuration
  - name: workers-chrony-configuration
- infraEnvName: hp
  configs:
  - name: nm-conf-prod-lark-site1-cisco
  - name: nm-conf-prod-lark-site1-dell
"""
VALUES = read_values(load_values(FILE))


# ── Limits ───────────────────────────────────────────────────────────────────


def test_cluster_nodes_sums_every_nodepools_replicas_as_the_chart_renders_them() -> None:
    assert nodes_of(VALUES) == 6, "a NodePool without replicas is the chart's 1"
    assert nodes_in(FILE) == 6
    assert nodes_in("nodepool: [") == 0, "a file that does not parse is refused elsewhere"


def test_growth_over_the_maximum_is_refused_and_names_the_policy() -> None:
    lines = growth_refusals(
        [limit(40, name="max-nodes")], Measure.CLUSTER_NODES, before=40, after=41, subject="x"
    )
    assert lines == ["policy max-nodes: x would have 41 nodes (it has 40), over the maximum of 40"]


def test_what_is_already_over_is_kept_and_may_shrink_or_stay() -> None:
    policies = [limit(40)]
    for after in (46, 45, 12):
        assert (
            growth_refusals(policies, Measure.CLUSTER_NODES, before=46, after=after, subject="x")
            == []
        )
    assert growth_refusals(policies, Measure.CLUSTER_NODES, before=46, after=47, subject="x")


def test_something_new_is_refused_whenever_it_starts_over() -> None:
    assert (
        growth_refusals([limit(40)], Measure.CLUSTER_NODES, before=None, after=40, subject="x")
        == []
    )
    [line] = growth_refusals([limit(40)], Measure.CLUSTER_NODES, before=None, after=41, subject="x")
    assert "(it has" not in line


def test_only_limits_on_the_measure_count() -> None:
    policies = [
        limit(2, "mce-servers", "b"),
        limit(5, name="a"),
        policy({"replace": {"machineConfig": {"from": "x", "to": "y"}}}),
    ]
    assert [p.name for p in limits_of(policies, Measure.CLUSTER_NODES)] == ["a"]
    [line] = growth_refusals(policies, Measure.MCE_SERVERS, before=2, after=3, subject="MCE m")
    assert line.endswith("3 servers (it has 2), over the maximum of 2")


# ── Replacements ─────────────────────────────────────────────────────────────


def test_a_machine_config_swap_names_to_where_from_was() -> None:
    assert swapped(
        CHRONY, ("a", "workers-chrony-configuration", "b"), cluster_name="c", catalog=CATALOG
    ) == (
        "a",
        "worker-ntp-configuration",
        "b",
    )
    assert swapped(CHRONY, ("a",), cluster_name="c", catalog=CATALOG) is None


def test_a_target_already_listed_is_not_added_twice() -> None:
    both = ("worker-ntp-configuration", "workers-chrony-configuration")
    assert swapped(CHRONY, both, cluster_name="c", catalog=CATALOG) == ("worker-ntp-configuration",)


def test_a_network_swap_matches_by_the_template_the_ci_renders_from() -> None:
    [first, third] = swaps(GENERIC, VALUES, cluster_name="prod-lark-site1", catalog=CATALOG)
    assert (first.index, first.after) == (0, ("nm-conf", "workers-chrony-configuration"))
    assert first.replaced == ("nm-conf-prod-lark-site1-dell",)
    # dell-data is its own template (the longest suffix wins), so the second pool is not dell's
    assert third.index == 2
    assert third.after == ("nm-conf",), "two network configs become the one generic"


def test_a_network_swap_to_a_hardware_type_writes_the_clusters_own_name() -> None:
    [found] = swaps(TO_DELL, VALUES, cluster_name="prod-lark-site1", catalog=CATALOG)
    assert found.after == ("nm-conf-prod-lark-site1-dell",), "already there: written once"


def test_swaps_can_be_limited_to_some_nodepools() -> None:
    assert [s.index for s in swaps(CHRONY, VALUES, cluster_name="c", catalog=CATALOG)] == [0, 1]
    assert [
        s.index for s in swaps(CHRONY, VALUES, cluster_name="c", catalog=CATALOG, only=[1])
    ] == [1]


def test_a_network_config_whose_template_is_gone_is_matched_by_its_suffix() -> None:
    gone = replacement({"networkConfig": {"fromHardware": ["hpe"], "toHardware": "generic"}})
    assert swapped(gone, ("nm-conf-x-hpe", "x-hpe"), cluster_name="x", catalog=CATALOG) == (
        "nm-conf",
        "x-hpe",
    )


# ── What an edit changes ─────────────────────────────────────────────────────


def test_changed_pools_are_those_whose_configs_or_tuning_change_or_that_are_new() -> None:
    replicas = FILE.replace("replicas: 3", "replicas: 9")
    assert changed_pools(VALUES, read_values(load_values(replicas))) == set(), "replicas only"
    configs = FILE.replace("  - name: worker-ntp-configuration\n", "")
    assert changed_pools(VALUES, read_values(load_values(configs))) == {1}
    tuning = FILE.replace("- infraEnvName: hp\n", "- infraEnvName: hp\n  tuningConfig: t\n")
    assert changed_pools(VALUES, read_values(load_values(tuning))) == {2}
    added = FILE + "- infraEnvName: new\n  replicas: 1\n"
    assert changed_pools(VALUES, read_values(load_values(added))) == {3}
    assert changed_pools(None, VALUES) == {0, 1, 2}


def test_reordered_configs_are_no_change() -> None:
    reordered = FILE.replace(
        "  - name: nm-conf-prod-lark-site1-dell\n  - name: workers-chrony-configuration\n",
        "  - name: workers-chrony-configuration\n  - name: nm-conf-prod-lark-site1-dell\n",
        1,
    )
    assert changed_pools(VALUES, read_values(load_values(reordered))) == set()


def test_a_flavors_inputs_name_from_by_name_or_by_hardware() -> None:
    values = {"nodepools": [{"configs": [{"name": "nm-conf", "hardware": "cisco"}]}]}
    assert flavor_uses(GENERIC, values)
    assert not flavor_uses(CHRONY, values)
    assert input_uses(CHRONY, [{"name": "workers-chrony-configuration"}])
    assert not input_uses(GENERIC, [{"name": "nm-conf", "hardware": "generic"}, "junk"])
    assert not flavor_uses(CHRONY, {"nodepools": "no list"})
