"""A new machine config's rules: its name, and its Butane's version (ADR-0077's amendment)."""

from __future__ import annotations

import pytest
from hypothesis import given
from hypothesis import strategies as st

from wingman_core.domain.git import RepoPath
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.new_machine_config import (
    OPENSHIFT_VERSION,
    ButaneCheck,
    ButaneRule,
    butane_checks,
    butane_problems,
    name_problems,
    new_config_path,
    taken_by,
)

FILES = [
    RepoPath(p)
    for p in (
        "mc-files/nic-ring-buffer.bu",
        "mc-files/worker-kubeletconfig-reserved",
        "mc-files/legacy/restored.bu",
        "mc-files/kubevirt/kubevirt-tuning.bu",
        "mc-files/templates/nm-conf-template.bu",
        "mc-files/templates/nm-conf-template-dell.bu",
        "mc-files/templates/worker-x.bu",
    )
]
CATALOG = MachineConfigCatalog.from_files(FILES)

STARTER = """variant: openshift
version: {OPENSHIFT_VERSION}
metadata:
  name: 99-worker-x
  labels:
    machineconfiguration.openshift.io/role: worker
"""


def broken(text: str) -> dict[ButaneRule, str | None]:
    return {c.rule: c.detail for c in butane_checks(text) if c.ok is False}


def test_the_starter_keeps_every_rule() -> None:
    assert butane_checks(STARTER) == [ButaneCheck(rule, True) for rule in ButaneRule]
    assert butane_problems(STARTER) == []
    quoted = STARTER.replace("version: {OPENSHIFT_VERSION}", 'version: "{OPENSHIFT_VERSION}"')
    assert butane_problems(quoted) == [], "the CI fills it in inside quotes too"


@pytest.mark.parametrize(
    ("version", "shown"),
    [
        ("4.18.0", "'4.18.0'"),
        ("4.18", "4.18"),
        ("4", "4"),
        ("{OPENSHIFT_VERSION}-x", "'{OPENSHIFT_VERSION}-x'"),
    ],
)
def test_a_version_that_is_not_the_placeholder_is_refused_in_plain_words(
    version: str, shown: str
) -> None:
    text = STARTER.replace("{OPENSHIFT_VERSION}", version, 1)
    assert broken(text) == {
        ButaneRule.VERSION: (
            f"version is {shown}: it must be exactly {OPENSHIFT_VERSION}; the platform CI fills "
            "it with each cluster's OpenShift version, so the config follows the version of "
            "every cluster that names it"
        )
    }


def test_a_missing_version_variant_or_name_is_refused() -> None:
    bare = "storage: {}\n"
    assert broken(bare) == {
        ButaneRule.VARIANT: "variant is missing: it must be openshift",
        ButaneRule.METADATA_NAME: "metadata.name is missing: the MachineConfig's name",
        ButaneRule.VERSION: (
            f"version is missing: it must be {OPENSHIFT_VERSION}; the platform CI fills it with "
            "each cluster's OpenShift version, so the config follows the version of every "
            "cluster that names it"
        ),
    }
    fcos = STARTER.replace("variant: openshift", "variant: fcos")
    assert broken(fcos) == {ButaneRule.VARIANT: "variant is 'fcos': it must be openshift"}


def test_text_that_is_not_yaml_once_filled_in_checks_nothing_else() -> None:
    checks = butane_checks("variant: openshift\nversion: {OPENSHIFT_VERSION}\nmetadata: [\n")
    assert checks[0].rule is ButaneRule.YAML and checks[0].ok is False
    assert (checks[0].detail or "").startswith(
        f"not valid YAML once {OPENSHIFT_VERSION} is filled in:"
    )
    assert [c.ok for c in checks[1:]] == [None, None, None]
    assert broken("- a list\n") == {
        ButaneRule.YAML: "a Butane config is one YAML mapping (variant, version, metadata, ...)"
    }
    assert broken("a: 1\n---\nb: 2\n")[ButaneRule.YAML], "two documents"
    assert "characters; at most" in (broken("x" * 70_000)[ButaneRule.YAML] or "")


@given(st.text(max_size=200))
def test_any_text_is_checked_without_raising(text: str) -> None:
    checks = butane_checks(text)
    assert [c.rule for c in checks] == list(ButaneRule)


def test_a_name_the_ci_resolves_elsewhere_or_already_has_is_refused() -> None:
    assert name_problems("worker-x", CATALOG) == []
    assert new_config_path("worker-x") == RepoPath("mc-files/worker-x.bu")
    assert "is not a config name" in name_problems("Worker_X", CATALOG)[0]
    assert "network config" in name_problems("nm-conf", CATALOG)[0]
    assert name_problems("x-dell", CATALOG) == [
        "name 'x-dell' ends in -dell: the CI renders the dell network template for that name "
        "instead of a file"
    ]
    assert taken_by("nic-ring-buffer", FILES) == RepoPath("mc-files/nic-ring-buffer.bu")
    assert taken_by("worker-kubeletconfig-reserved", FILES) == FILES[1], "a file without .bu"
    assert taken_by("restored", FILES) == RepoPath("mc-files/legacy/restored.bu"), "legacy/ too"
    assert taken_by("kubevirt-tuning", FILES) == FILES[3], "any folder"
    assert taken_by("worker-x", FILES) is None, "templates/ holds no static config"
