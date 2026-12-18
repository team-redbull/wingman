"""Policy files: the document, its strict checks, and what ``mc-files/`` says (ADR-0076)."""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import pytest
from hypothesis import example, given
from hypothesis import strategies as st

from wingman_core.domain.git import RepoPath
from wingman_core.testing.fixtures import default_fixture_root
from wingman_day1.domain.errors import InvalidPolicyError
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.policies import (
    Measure,
    PolicyKind,
    catalog_problems,
    dump_policy,
    parse_policy,
    validate_policy,
)

DAY1 = default_fixture_root() / "gitops-day1" / "platform-config"
POLICIES = DAY1 / "policies"
MC_FILES = DAY1 / "mc-files"


def catalog() -> MachineConfigCatalog:
    return MachineConfigCatalog.from_files(
        RepoPath(f"mc-files/{p.relative_to(MC_FILES).as_posix()}")
        for p in MC_FILES.rglob("*")
        if p.is_file()
    )


def doc(spec: object, name: str = "p") -> dict[str, object]:
    return {
        "apiVersion": "wingman.io/v1",
        "kind": "Policy",
        "metadata": {"name": name},
        "spec": spec,
    }


LIMIT = {"limit": {"measure": "cluster-nodes", "max": 40}}
SWAP = {"replace": {"machineConfig": {"from": "a-config", "to": "b-config"}}}


@pytest.mark.parametrize("path", sorted(POLICIES.glob("*.yaml")), ids=lambda p: p.stem)
def test_every_fixture_policy_parses_and_names_what_mc_files_offers(path: Path) -> None:
    policy = parse_policy(path.read_text(encoding="utf-8"), expected_name=path.stem)
    assert catalog_problems(policy, catalog()) == []


def test_the_adr_examples_read_as_their_kinds() -> None:
    nodes = parse_policy((POLICIES / "max-nodes-per-cluster.yaml").read_text())
    assert nodes.policy_kind is PolicyKind.LIMIT
    assert nodes.spec.limit is not None
    assert (nodes.spec.limit.measure, nodes.spec.limit.maximum) == (Measure.CLUSTER_NODES, 40)
    assert nodes.summary() == "cluster-nodes ≤ 40"
    chrony = parse_policy((POLICIES / "chrony-to-ntp.yaml").read_text())
    assert chrony.policy_kind is PolicyKind.REPLACE
    assert chrony.spec.replace is not None
    assert chrony.spec.replace.deadline == dt.date(2027, 3, 31)
    assert chrony.summary() == (
        "workers-chrony-configuration → worker-ntp-configuration by 2027-03-31"
    )
    network = parse_policy((POLICIES / "generic-network.yaml").read_text())
    assert network.summary() == "dell, dell-data, cisco → generic by 2027-06-30"


def test_a_file_whose_name_is_not_its_stem_is_refused() -> None:
    with pytest.raises(InvalidPolicyError, match="does not match its file") as caught:
        parse_policy(dump_policy(validate_policy(doc(LIMIT, "a"))), expected_name="b")
    assert caught.value.problems == ("metadata.name is 'a', the file is b.yaml",)


@pytest.mark.parametrize(
    ("spec", "where"),
    [
        ({"limit": {"measure": "cluster-cpus", "max": 4}}, "spec.limit.measure"),
        ({"limit": {"measure": "cluster-nodes", "max": 0}}, "spec.limit.max"),
        ({"limit": {"measure": "cluster-nodes", "max": "40"}}, "spec.limit.max"),
        ({"limit": {"measure": "cluster-nodes", "max": 4, "soft": True}}, "spec.limit.soft"),
        ({**LIMIT, **SWAP}, "spec"),
        ({}, "spec"),
        ({"quota": {}}, "spec.quota"),
        ({"replace": {"machineConfig": {"from": "a", "to": "a"}}}, "spec.replace.machineConfig"),
        ({"replace": {"machineConfig": {"from": "nm-conf", "to": "b"}}}, "machineConfig.from"),
        ({"replace": {"machineConfig": {"from": "A_b", "to": "b"}}}, "machineConfig.from"),
        ({"replace": {"deadline": "2027-01-01"}}, "spec.replace"),
        (
            {"replace": {"networkConfig": {"fromHardware": [], "toHardware": "generic"}}},
            "networkConfig.fromHardware",
        ),
        (
            {"replace": {"networkConfig": {"fromHardware": ["dell", "dell"], "toHardware": "x"}}},
            "networkConfig.fromHardware",
        ),
        (
            {"replace": {"networkConfig": {"fromHardware": ["dell"], "toHardware": "dell"}}},
            "spec.replace.networkConfig",
        ),
        (
            {"replace": {**SWAP["replace"], "deadline": "someday"}},
            "spec.replace.deadline",
        ),
    ],
)
def test_a_document_that_breaks_a_rule_is_refused_at_its_path(spec: object, where: str) -> None:
    with pytest.raises(InvalidPolicyError) as caught:
        validate_policy(doc(spec))
    assert any(where in problem for problem in caught.value.problems), caught.value.problems


@pytest.mark.parametrize(
    "document",
    [
        {**doc(LIMIT), "apiVersion": "wingman.io/v2"},
        {**doc(LIMIT), "kind": "Spec"},
        {**doc(LIMIT), "extra": 1},
        {**doc(LIMIT), "metadata": {"name": "Not_A_Label"}},
        {**doc(LIMIT), "metadata": {"name": "p", "owner": "x"}},
    ],
)
def test_the_envelope_is_checked_too(document: dict[str, object]) -> None:
    with pytest.raises(InvalidPolicyError):
        validate_policy(document)


def test_a_file_that_is_not_a_yaml_mapping_is_refused() -> None:
    with pytest.raises(InvalidPolicyError, match="not valid YAML"):
        parse_policy("a: [")
    with pytest.raises(InvalidPolicyError, match="not a YAML mapping"):
        parse_policy("- a\n")


def test_the_file_is_written_with_the_file_names_and_a_plain_date() -> None:
    policy = validate_policy(doc({"replace": {**SWAP["replace"], "deadline": "2027-03-31"}}))
    text = dump_policy(policy)
    assert "from: a-config\n" in text
    assert "deadline: 2027-03-31\n" in text, "a YAML date, not a quoted string"
    assert "network" not in text, "no empty kind is written"
    assert parse_policy(text) == policy


def test_catalog_problems_name_a_missing_target_and_unknown_hardware() -> None:
    gone = validate_policy(
        doc({"replace": {"machineConfig": {"from": "x", "to": "nic-ring-bufer"}}})
    )
    assert catalog_problems(gone, catalog()) == [
        "spec.replace.machineConfig.to: 'nic-ring-bufer' is not in mc-files/ "
        "(did you mean 'nic-ring-buffer'?)"
    ]
    legacy = validate_policy(
        doc({"replace": {"machineConfig": {"from": "x", "to": "restored-example-config"}}})
    )
    assert "legacy/" in catalog_problems(legacy, catalog())[0]
    network = validate_policy(
        doc({"replace": {"networkConfig": {"fromHardware": ["hp"], "toHardware": "gen"}}})
    )
    problems = catalog_problems(network, catalog())
    assert [p.split(":")[0] for p in problems] == [
        "spec.replace.networkConfig.fromHardware",
        "spec.replace.networkConfig.toHardware",
    ]
    assert catalog_problems(validate_policy(doc(LIMIT)), catalog()) == []


_labels = st.from_regex(r"[a-z][a-z0-9]{0,8}(-[a-z0-9]{1,6}){0,2}", fullmatch=True)


@given(
    name=_labels,
    measure=st.sampled_from(Measure),
    maximum=st.integers(min_value=1, max_value=100_000),
    description=st.text(max_size=80),
)
# PyYAML wrote a NEL raw in a single-quoted scalar, which read back as a space
@example(name="a", measure=Measure.CLUSTER_NODES, maximum=1, description="\x85")
@example(name="a", measure=Measure.CLUSTER_NODES, maximum=1, description="שלום\x85")
def test_a_limit_round_trips_through_its_file(
    name: str, measure: Measure, maximum: int, description: str
) -> None:
    policy = validate_policy(
        {
            **doc({"limit": {"measure": measure.value, "max": maximum}}, name),
            "metadata": {"name": name, "description": description},
        }
    )
    assert parse_policy(dump_policy(policy), expected_name=name) == policy


@given(
    source=_labels,
    target=_labels,
    deadline=st.none() | st.dates(min_value=dt.date(2000, 1, 1), max_value=dt.date(2999, 12, 31)),
)
def test_a_replacement_round_trips_through_its_file(
    source: str, target: str, deadline: dt.date | None
) -> None:
    if source == target or "nm-conf" in (source, target):
        return
    replace: dict[str, object] = {"machineConfig": {"from": source, "to": target}}
    if deadline is not None:
        replace["deadline"] = deadline.isoformat()
    policy = validate_policy(doc({"replace": replace}))
    assert parse_policy(dump_policy(policy)) == policy
