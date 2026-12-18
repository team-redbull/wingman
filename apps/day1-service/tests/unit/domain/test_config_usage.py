"""What uses each config, and what a file nothing uses is (ADR-0077)."""

from __future__ import annotations

from wingman_core.domain.git import RepoPath
from wingman_day1.domain.cluster_file import load_values, read_values
from wingman_day1.domain.config_usage import (
    ConfigId,
    ConfigKind,
    ConfigState,
    Names,
    Source,
    added_words,
    config_files,
    flavor_names,
    input_names,
    mc_files_words,
    named_ids,
    nodepool_names,
    rendered_from,
    replaced_ids,
    replacement_names,
    usage,
    words_of,
)
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.policies import Replace, validate_policy
from wingman_day1.domain.tuning_profiles import TuningCatalog, TuningKind, TuningProfile

CATALOG = MachineConfigCatalog.from_files(
    RepoPath(p)
    for p in (
        "mc-files/nic-ring-buffer.bu",
        "mc-files/worker-kubeletconfig-reserved",
        "mc-files/legacy/restored.bu",
        "mc-files/kubevirt/kubevirt-tuning.bu",
        "mc-files/templates/nm-conf-template.bu",
        "mc-files/templates/nm-conf-template-dell.bu",
        "mc-files/templates/nm-conf-template-dell-data.bu",
        "mc-files/nm-conf-x-dell.bu",
    )
)


def profile(name: str, path: str) -> TuningProfile:
    return TuningProfile(name, TuningKind.TUNED, None, RepoPath(path))


TUNING = TuningCatalog(
    shared={"tuned-a": profile("tuned-a", "tuning/tuned-a.yaml")},
    variants={"prod-x": {"tuned-a": profile("tuned-a", "tuning/prod-x/tuned-a.yaml")}},
)
MC = ConfigKind.MACHINE_CONFIG
TEMPLATE = ConfigKind.NETWORK_TEMPLATE
PROFILE = ConfigKind.TUNING_PROFILE
VARIANT = ConfigKind.TUNING_VARIANT


def replacement(spec: object) -> Replace:
    policy = validate_policy(
        {
            "apiVersion": "wingman.io/v1",
            "kind": "Policy",
            "metadata": {"name": "p"},
            "spec": {"replace": spec},
        }
    )
    assert policy.spec.replace is not None
    return policy.spec.replace


def test_the_files_listed_are_what_the_catalogues_offer() -> None:
    listed = {
        (f.id.kind, f.id.name, f.id.cluster): str(f.path) for f in config_files(CATALOG, TUNING)
    }
    assert listed == {
        (MC, "nic-ring-buffer", None): "mc-files/nic-ring-buffer.bu",
        (MC, "worker-kubeletconfig-reserved", None): "mc-files/worker-kubeletconfig-reserved",
        (MC, "kubevirt-tuning", None): "mc-files/kubevirt/kubevirt-tuning.bu",
        (TEMPLATE, "generic", None): "mc-files/templates/nm-conf-template.bu",
        (TEMPLATE, "dell", None): "mc-files/templates/nm-conf-template-dell.bu",
        (TEMPLATE, "dell-data", None): "mc-files/templates/nm-conf-template-dell-data.bu",
        (PROFILE, "tuned-a", None): "tuning/tuned-a.yaml",
        (VARIANT, "tuned-a", "prod-x"): "tuning/prod-x/tuned-a.yaml",
    }, "not legacy/, nor a static file a template captures"


def test_words_are_every_name_like_token_and_a_file_name_counts_without_its_suffix() -> None:
    assert words_of("- name: nic-ring-buffer  # Tuned, see x.bu.") == {
        "name",
        "nic-ring-buffer",
        "see",
        "x.bu",
        "x",
    }
    assert words_of("tuning/prod-x/tuned-a.yaml") == {"tuning", "prod-x", "tuned-a.yaml", "tuned-a"}
    diff = "--- a/f.yaml\n+++ b/f.yaml\n@@ -1 +1,2 @@\n-  - name: gone\n+  - name: kept\n context\n"
    assert added_words(diff) == {"name", "kept"}


def test_a_flavor_names_configs_hardware_and_profiles() -> None:
    values = {
        "nodepools": [
            {
                "configs": [
                    {"name": "nm-conf", "hardware": "dell"},
                    {"name": "nic-ring-buffer"},
                    "not an entry",
                ],
                "tuning_config": ["tuned-a"],
            },
            {"configs": [{"name": "nm-conf"}], "tuning_config": "tuned-b"},
            "not a pool",
        ]
    }
    assert flavor_names(values) == Names(
        configs=frozenset({"nic-ring-buffer", "nm-conf"}),
        hardware=frozenset({"dell"}),
        tuning=frozenset({"tuned-a", "tuned-b"}),
    )
    assert input_names("not a list") == Names()


def test_a_cluster_files_mc_files_list_is_read_from_its_text() -> None:
    text = (
        "owner: {}\nnodepool: []\n# === Added by CI ===\nmcFiles:\n- nic-ring-buffer\n"
        "  - 'nm-conf-x-dell'  # a comment-only-word\nmcConfigMap:\n- name: not-this-one\n"
    )
    assert mc_files_words(text) == {"nic-ring-buffer", "nm-conf-x-dell"}
    assert mc_files_words("mcFiles: [a, b]\nother: c\n") == {"a", "b"}
    assert mc_files_words("owner: {}\n") == frozenset()


def test_a_network_name_counts_for_the_template_the_ci_renders_it_from() -> None:
    assert rendered_from("nm-conf", CATALOG) == "generic"
    assert rendered_from("nm-conf-x-dell-data", CATALOG) == "dell-data", "the longest suffix"
    assert rendered_from("nm-conf-x-dell", CATALOG) == "dell"
    assert rendered_from("nm-conf-x-cisco", CATALOG) is None
    assert rendered_from("nm-conf-x-cisco", CATALOG, ["cisco"]) == "cisco", "a template gone"
    assert rendered_from("nic-ring-buffer", CATALOG, ["buffer"]) is None


def test_a_profile_counts_for_the_shared_file_and_the_clusters_own_variant() -> None:
    found = named_ids(Names(tuning=frozenset({"tuned-a"})), CATALOG, cluster="prod-x")
    assert found == {ConfigId(PROFILE, "tuned-a"), ConfigId(VARIANT, "tuned-a", "prod-x")}
    words = named_ids(Names(words=frozenset({"dell"})), CATALOG)
    assert ConfigId(TEMPLATE, "dell") in words and ConfigId(MC, "dell") in words


def test_the_states_a_used_an_unused_and_a_left_behind_file() -> None:
    lark = read_values(
        load_values(
            "nodepool:\n- infraEnvName: a\n  configs:\n  - name: nm-conf-lark-dell\n"
            "  - name: nic-ring-buffer\n  tuningConfig: tuned-a\n"
        )
    )
    sources = [
        Source(("lark", 0), nodepool_names(lark.nodepools[0]), cluster="lark"),
        Source(("lark", 1), nodepool_names(lark.nodepools[0]), cluster="lark"),
        Source("policy", replacement_names(replacement(
            {"machineConfig": {"from": "nic-ring-buffer", "to": "worker-kubeletconfig-reserved"}}
        ))),
    ]  # fmt: skip
    used = usage(sources, CATALOG, clusters={"lark"})
    assert used.of(ConfigId(MC, "nic-ring-buffer")) == (("lark", 0), ("lark", 1))
    assert used.state(ConfigId(MC, "nic-ring-buffer")) is ConfigState.USED, "its from is no use"
    assert used.of(ConfigId(MC, "worker-kubeletconfig-reserved")) == ("policy",), "its to"
    assert used.state(ConfigId(TEMPLATE, "dell")) is ConfigState.USED
    assert used.state(ConfigId(TEMPLATE, "dell-data")) is ConfigState.UNUSED
    assert used.state(ConfigId(PROFILE, "tuned-a")) is ConfigState.USED
    assert used.state(ConfigId(VARIANT, "tuned-a", "lark")) is ConfigState.USED
    assert used.state(ConfigId(VARIANT, "tuned-a", "prod-x")) is ConfigState.ORPHANED
    assert used.state(ConfigId(MC, "kubevirt-tuning")) is ConfigState.UNUSED


def test_a_replacement_replaces_its_from_and_uses_its_to() -> None:
    machine = replacement({"machineConfig": {"from": "a", "to": "b"}})
    assert replaced_ids(machine) == [ConfigId(MC, "a")]
    assert replacement_names(machine) == Names(configs=frozenset({"b"}))
    network = replacement(
        {"networkConfig": {"fromHardware": ["dell", "cisco"], "toHardware": "generic"}}
    )
    assert replaced_ids(network) == [ConfigId(TEMPLATE, "dell"), ConfigId(TEMPLATE, "cisco")]
    assert replacement_names(network) == Names(hardware=frozenset({"generic"}))
