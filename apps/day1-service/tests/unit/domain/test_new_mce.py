"""What a new Customer MCE's name and values must be before anything is sent (ADR-0082)."""

from __future__ import annotations

import pytest

from wingman_day1.domain.new_mce import MAX_VALUES_BYTES, mce_values_problems, new_mce_problems


@pytest.mark.parametrize(
    ("name", "site"),
    [("ocp4-prod-mce-site1-d", "site1"), ("ocp4-dev-mce-site-a-b", "site-a")],
)
def test_a_name_of_the_convention_for_its_site_is_taken(name: str, site: str) -> None:
    assert new_mce_problems(name, site=site) == []


@pytest.mark.parametrize(
    ("name", "problem"),
    [
        ("ocp4-prod-mce-site2-d", "does not follow ocp4-<env>-mce-site1-<letter>"),
        ("ocp4-stage-mce-site1-d", "does not follow"),
        ("prod-mce-site1-d", "does not follow"),
        ("ocp4-prod-mce-site1-D", "does not follow"),
        ("ocp4-prod-mce-site1-d\n", "lowercase letters, digits and '-'"),
        ("ocp4-prod-mce-site1-ab", "one letter, a to z, not 'ab'"),
        ("ocp4-prod-mce-site1-1", "one letter, a to z, not '1'"),
        ("ocp4-prod-seed-site1-az1-b", "a seed's name"),
        ("ocp4-prod-mce-seed-site1-a", "a seed's name"),
    ],
)
def test_any_other_name_is_refused_with_why(name: str, problem: str) -> None:
    [found] = new_mce_problems(name, site="site1")
    assert problem in found


def test_a_name_over_the_workflows_length_is_refused_though_it_follows_the_convention() -> None:
    longest = "ocp4-prod-mce-elevenchars-a"
    assert len(longest) == 27
    assert new_mce_problems(longest, site="elevenchars") == []
    [found] = new_mce_problems("ocp4-prod-mce-twelveletter-a", site="twelveletter")
    assert found.endswith("is 28 characters; create-upi-cluster takes at most 27")


def test_the_networks_site_prefix_is_read_in_the_name() -> None:
    assert new_mce_problems("ocp4-prod-mce-fsite1-d", site="site1", prefix="f") == []
    [found] = new_mce_problems("ocp4-prod-mce-fsite1-d", site="site1")
    assert "does not follow" in found


@pytest.mark.parametrize("text", ["mastertag: 4.20.24-x86_64\n", "a: 1\nb: {c: [1, 2]}", "{}"])
def test_one_yaml_mapping_is_an_mces_values(text: str) -> None:
    assert mce_values_problems(text) == []


@pytest.mark.parametrize(
    ("text", "problem"),
    [
        ("- a\n- b\n", "the document is a list"),
        ("just text", "the document is a str"),
        ("a: 1\n---\nb: 2\n", "found 2 documents"),
        ("a: 1\na: 2\n", "duplicate key 'a'"),
        ("a: [1", "line 1"),
        ("a: '\ud800'", "values:"),
    ],
)
def test_anything_else_is_not(text: str, problem: str) -> None:
    [found] = mce_values_problems(text)
    assert found.startswith("values: ")
    assert problem in found


def test_values_are_measured_in_bytes() -> None:
    fits = "a: " + "x" * (MAX_VALUES_BYTES - 3)
    assert mce_values_problems(fits) == []
    [found] = mce_values_problems(fits + "x")
    assert "at most 65536" in found
    assert mce_values_problems("a: " + "é" * (MAX_VALUES_BYTES // 2)) != []
