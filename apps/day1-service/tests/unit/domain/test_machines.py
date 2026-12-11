"""The condition helpers the nodes view's rules share (ADR-0038)."""

from __future__ import annotations

import pytest

from wingman_day1.domain.machines import condition, is_true, one_line, sentence
from wingman_day1.domain.status import Condition


def _condition(kind: str, status: str) -> Condition:
    return Condition(type=kind, status=status, reason="", message="")


def test_condition_is_the_first_of_its_type_or_none() -> None:
    first, second = _condition("Ready", "True"), _condition("Ready", "False")

    assert condition((first, second), "Ready") is first
    assert condition((first,), "NodeHealthy") is None


@pytest.mark.parametrize(("status", "true"), [("True", True), ("False", False), ("Unknown", False)])
def test_is_true_only_for_a_reported_true(status: str, true: bool) -> None:
    assert is_true((_condition("Ready", status),), "Ready") is true
    assert is_true((), "Ready") is False


@pytest.mark.parametrize(
    ("text", "line"),
    [
        ("one line", "one line"),
        ("  first\n\n  second  \n", "first; second"),
        ("", ""),
    ],
)
def test_one_line_joins_the_non_blank_lines(text: str, line: str) -> None:
    assert one_line(text) == line


@pytest.mark.parametrize(
    ("text", "words"),
    [
        ("Waiting for the Agent.", "Waiting for the Agent"),
        ("Draining.\nPods left. ", "Draining.; Pods left"),
        ("no period", "no period"),
    ],
)
def test_sentence_is_one_line_without_its_closing_period(text: str, words: str) -> None:
    assert sentence(text) == words
