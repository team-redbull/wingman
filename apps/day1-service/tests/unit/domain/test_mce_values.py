"""An MCE's ``values.yaml`` as JSON values, as Helm reads it (ADR-0082)."""

from __future__ import annotations

import json

import pytest

from wingman_day1.domain.errors import InvalidClusterFileError
from wingman_day1.domain.mce_values import mce_values


def test_the_values_are_what_helm_reads() -> None:
    text = """\
# A comment is not a value
mastertag: 4.20.9-x86_64
disableProxy: yes
size: 12
ratio: 1.5
since: 2026-12-28
at: 2026-12-28T10:00:00
none:
dns: {zone: example.internal, 8080: port, true: flag}
list: [a, {b: 1}]
"""
    values = mce_values(text)
    assert values == {
        "mastertag": "4.20.9-x86_64",
        "disableProxy": True,
        "size": 12,
        "ratio": 1.5,
        "since": "2026-12-28",
        "at": "2026-12-28T10:00:00",
        "none": None,
        "dns": {"zone": "example.internal", "8080": "port", "true": "flag"},
        "list": ["a", {"b": 1}],
    }
    json.dumps(values, allow_nan=False)


@pytest.mark.parametrize("text", ["", "# only a comment\n", "---\n"])
def test_a_file_that_sets_nothing_has_no_values(text: str) -> None:
    assert mce_values(text) == {}


@pytest.mark.parametrize(
    ("text", "problem"),
    [
        ("a: !!binary aGk=", "a is a bytes"),
        ("a: {b: [1, !!set {x}]}", "a.b[1] is a set"),
        ("a: .nan", "a is not a finite number"),
        ("a: &a [*a]", "is nested too deep"),
        ("- a", "the document is a list"),
        ("a: 1\na: 2", "duplicate key"),
    ],
)
def test_what_json_cannot_hold_is_refused_with_where(text: str, problem: str) -> None:
    with pytest.raises(InvalidClusterFileError) as caught:
        mce_values(text)
    [found] = caught.value.problems
    assert problem in found
