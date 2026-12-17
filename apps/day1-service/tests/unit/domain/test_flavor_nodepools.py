"""A flavor cluster's logical nodepools are its flavor's, by name (ADR-0075, points 1a, 6 and 8)."""

from __future__ import annotations

from typing import Any

from wingman_day1.domain.empty_nodepools import is_empty_in_file, removal_problems
from wingman_day1.domain.flavor_nodepools import (
    all_named,
    create_problems,
    edit_problems,
    flavor_names,
    flavor_problems,
    with_flavor_names,
)

SOLR = ("primary", "replicas")
ADDED = "is of no logical nodepool of flavor solr (primary, replicas)"


def entry(infra_env: str, name: str | None = None, replicas: int | None = 2) -> dict[str, Any]:
    found: dict[str, Any] = {"infraEnvName": infra_env}
    if name is not None:
        found["name"] = name
    if replicas is not None:
        found["replicas"] = replicas
    return found


def file(*entries: dict[str, Any]) -> dict[str, Any]:
    return {"nodepool": list(entries)}


# ── A flavor's names ─────────────────────────────────────────────────────────


def test_a_flavors_names_are_its_nodepools_suffixes_one_per_nodepool() -> None:
    values = {"nodepools": [{"name_suffix": "primary"}, {}, {"name_suffix": ""}]}
    assert flavor_names(values, 4) == ("primary", None, None, None), "structure-only: unnamed"
    assert all_named(("primary", "replicas")) and not all_named(("primary", None))
    assert not all_named(()), "a flavor with no nodepools names none"


def test_every_nodepool_of_a_flavor_needs_its_own_name() -> None:
    values = {"nodepools": [{"name_suffix": "primary"}, {}, {"name_suffix": "primary"}]}
    assert flavor_problems(values, 3) == [
        "nodepools[1].name_suffix: a flavor's nodepool needs a name: its NodePools are named "
        "<InfraEnv>-<name> (ADR-0075)",
        "nodepools[2].name_suffix: primary is nodepools[0]'s name already; each logical nodepool "
        "of a flavor has its own (ADR-0075)",
    ]
    named = {"nodepools": [{"name_suffix": "primary"}, {"name_suffix": "replicas"}]}
    assert flavor_problems(named, 2) == []


# ── A create ─────────────────────────────────────────────────────────────────


def test_a_create_names_each_nodepool_as_its_flavor_and_adds_none() -> None:
    sent = {"nodepools": [{"infra_env": "a"}, {"infra_env": "b", "name_suffix": "replicas"}]}
    assert create_problems(sent, SOLR, flavor="solr") == []
    assert with_flavor_names(sent, SOLR)["nodepools"] == [
        {"infra_env": "a", "name_suffix": "primary"},
        {"infra_env": "b", "name_suffix": "replicas"},
    ]
    extra = {"nodepools": [{}, {"name_suffix": "gpu"}, {}]}
    assert create_problems(extra, SOLR, flavor="solr") == [
        "nodepools[2]: flavor solr has 2 logical nodepools (primary, replicas); a logical "
        "nodepool comes only from the flavor (ADR-0075)",
        "nodepools[1].name_suffix: 'gpu' is not 'replicas': the flavor names this logical "
        "nodepool, and its NodePools are <InfraEnv>-replicas (ADR-0075)",
    ]
    assert create_problems({"nodepools": [{}]}, SOLR, flavor="solr") == [], "fewer: one at 0"


def test_an_older_flavor_without_names_creates_as_before() -> None:
    sent = {"nodepools": [{"name_suffix": "a"}, {"name_suffix": "b"}, {}]}
    assert create_problems(sent, (None, None), flavor="old") == [], "the person's suffixes, more"
    assert with_flavor_names(sent, (None, None)) == sent
    assert create_problems(sent, (), flavor="none") == [], "a flavor that declares no nodepool"


# ── An edit ──────────────────────────────────────────────────────────────────


def test_an_edit_adds_nodepools_of_the_flavors_logical_nodepools_only() -> None:
    old = file(entry("c200-mtl-az1", "c200-mtl-az1-primary"))
    new_type = file(*old["nodepool"], entry("c203-mtl-az1", "c203-mtl-az1-primary", 1))
    assert edit_problems(old, new_type, SOLR, flavor="solr") == [], "a node type added to it"
    raised = file(*old["nodepool"], entry("c200-mtl-az2", "c200-mtl-az2-replicas", 1))
    assert edit_problems(old, raised, SOLR, flavor="solr") == [], "an empty nodepool raised"
    gpu = file(*old["nodepool"], entry("g12-mtl-az1", "g12-mtl-az1-gpu", 1))
    (problem,) = edit_problems(old, gpu, SOLR, flavor="solr")
    assert problem.startswith(f"nodepool[1].name: NodePool g12-mtl-az1-gpu {ADDED}")
    assert "its name ends in -gpu" in problem
    bare = file(*old["nodepool"], entry("g12-mtl-az1", "g12-mtl-az1", 1))
    (alone,) = edit_problems(old, bare, SOLR, flavor="solr")
    assert "its name is its InfraEnv alone" in alone


def test_an_older_clusters_own_groups_and_existing_nodepools_stay_editable() -> None:
    old = file(entry("r760-mtl-az1", "r760-mtl-az1"), entry("heron", "prod-heron-site1-dell-b"))
    grown = file(*old["nodepool"], entry("r760-mtl-az2", "r760-mtl-az2", 1))
    assert edit_problems(old, grown, SOLR, flavor="solr") == [], "made before names: its group"
    renamed = file(entry("r760-mtl-az1", "r760-mtl-az1", 5), old["nodepool"][1])
    assert edit_problems(old, renamed, SOLR, flavor="solr") == [], "existing NodePools unchecked"
    derived = file(*old["nodepool"], entry("r760-mtl-az3"))
    assert edit_problems(old, derived, SOLR, flavor="solr") == [], "no name: ADR-0071's refusal"
    gpu = file(*old["nodepool"], entry("r760-mtl-az2", "r760-mtl-az2-gpu"))
    assert edit_problems(old, gpu, (None,), flavor="old") == [], "an older flavor: as before"


# ── Deleting a NodePool ──────────────────────────────────────────────────────


def test_only_a_nodepool_at_0_replicas_in_the_file_may_be_removed() -> None:
    assert is_empty_in_file(entry("a", "a", 0))
    assert not is_empty_in_file(entry("a", "a", None)), "no key: the chart's 1"
    assert not is_empty_in_file({"replicas": False})
    old = file(entry("a", "a", 0), entry("b", "b", 2), entry("c", "c", None), entry("d", "d", 1))
    new = file(entry("d", "d", 1))
    assert removal_problems(old, new) == [
        "nodepool[1]: the edit removes NodePool b, which has 2 replicas; Wingman deletes only an "
        "empty NodePool: set its replicas to 0 first, and delete it once it has no node (ADR-0075)",
        "nodepool[2]: the edit removes NodePool c, which has the chart's 1 replicas; Wingman "
        "deletes only an empty NodePool: set its replicas to 0 first, and delete it once it has "
        "no node (ADR-0075)",
    ]
    renamed = file(entry("a", "a", 0), entry("b", "b-x", 2), entry("c", "c"), entry("d", "d", 1))
    (problem,) = removal_problems(old, renamed)
    assert problem.startswith("nodepool[1]: the edit removes NodePool b,"), "a rename removes it"
