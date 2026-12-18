"""A freeze policy's document (ADR-0079): strict, UTC, named ``freeze-``, and its scope checked."""

from __future__ import annotations

import datetime as dt

import pytest

from wingman_day1.domain.errors import InvalidPolicyError
from wingman_day1.domain.freeze_policy import freeze_problems
from wingman_day1.domain.policies import PolicyKind, dump_policy, parse_policy, validate_policy

UTC = dt.UTC


def doc(freeze: object, name: str = "freeze-x") -> dict[str, object]:
    return {
        "apiVersion": "wingman.io/v1",
        "kind": "Policy",
        "metadata": {"name": name},
        "spec": {"freeze": freeze},
    }


FREEZE = {
    "reason": "Incident in site1",
    "from": "2026-12-19T12:00:00+02:00",
    "until": "2026-12-21T18:00:00Z",
    "scope": {"sites": ["site1"], "mces": []},
}


def test_a_freeze_reads_in_utc_and_round_trips_through_its_file() -> None:
    policy = validate_policy(doc(FREEZE))
    assert policy.policy_kind is PolicyKind.FREEZE
    spec = policy.spec.freeze
    assert spec is not None
    assert spec.starts == dt.datetime(2026, 12, 19, 10, 0, tzinfo=UTC), "stored in UTC"
    assert policy.summary() == "frozen until 2026-12-21 18:00 UTC · site1"
    text = dump_policy(policy)
    assert "from: '2026-12-19T10:00:00Z'" in text
    assert parse_policy(text, expected_name="freeze-x") == policy
    core = spec.freeze("freeze-x")
    assert (core.sites, core.mces, core.whole_platform) == (("site1",), (), False)


@pytest.mark.parametrize(
    ("freeze", "name", "problem"),
    [
        ({**FREEZE, "until": "2026-12-19T09:00:00Z"}, "freeze-x", "until must come after from"),
        ({**FREEZE, "until": "2026-12-21T18:00:00"}, "freeze-x", "timezone"),
        ({**FREEZE, "reason": "  "}, "freeze-x", "a freeze says why"),
        ({**FREEZE, "scope": {"sites": ["Site 1"]}}, "freeze-x", "not a folder name"),
        ({**FREEZE, "scope": {"zones": ["az1"]}}, "freeze-x", "Extra inputs"),
        ({k: v for k, v in FREEZE.items() if k != "until"}, "freeze-x", "until"),
        (FREEZE, "holiday", "starts with 'freeze-'"),
    ],
)
def test_a_freeze_that_breaks_a_rule_is_refused(freeze: object, name: str, problem: str) -> None:
    with pytest.raises(InvalidPolicyError) as caught:
        validate_policy(doc(freeze, name))
    assert any(problem in p for p in caught.value.problems), caught.value.problems


def test_only_a_freeze_is_named_freeze() -> None:
    limit = doc(None, "freeze-limit")
    limit["spec"] = {"limit": {"measure": "cluster-nodes", "max": 3}}
    with pytest.raises(InvalidPolicyError):
        validate_policy(limit)


def test_the_day1_repo_and_the_clock_check_a_new_freeze() -> None:
    spec = validate_policy(doc({**FREEZE, "scope": {"sites": ["site1"], "mces": ["m-z"]}})).spec
    assert spec.freeze is not None
    now = dt.datetime(2026, 12, 22, tzinfo=UTC)
    assert freeze_problems(spec.freeze, ["site1"], ["m-a"], now, creating=True) == [
        "spec.freeze.scope.mces: no MCE 'm-z' in the day1 repo",
        "spec.freeze.until: a new freeze ends in the future",
    ]
    assert freeze_problems(spec.freeze, ["site1"], ["m-z"], now, creating=False) == []
