"""When an export may replace the copy held, and what an unreadable item keeps (ADR-0081)."""

from __future__ import annotations

import datetime as dt
from dataclasses import replace

import pytest

from wingman_day1.domain.handoff.checks import ImportRefusedError, judge, merged
from wingman_day1.domain.handoff.content import NetworkCopy
from wingman_day1.domain.handoff.decode import Decoded, decode
from wingman_day1.domain.handoff.families import Sample
from wingman_day1.infrastructure.fakes.network_series import example_copy as copy_of
from wingman_day1.infrastructure.fakes.network_series import samples_of

NOW = dt.datetime(2026, 12, 21, 12, 0, tzinfo=dt.UTC)
MAX_AGE = dt.timedelta(minutes=15)


def decoded(copy: NetworkCopy) -> Decoded:
    return decode(samples_of(copy), network="network2")


def test_a_first_or_newer_export_is_new_and_the_same_one_is_not() -> None:
    held = copy_of(generation=1_000)
    assert judge(decoded(held), None, held_since=None, max_age=MAX_AGE, now=NOW) is True
    newer = decoded(copy_of(generation=2_000))
    assert judge(newer, held, held_since=NOW, max_age=MAX_AGE, now=NOW) is True
    same = decoded(copy_of(generation=1_000))
    assert judge(same, held, held_since=NOW, max_age=MAX_AGE, now=NOW) is False


def test_an_older_export_is_refused() -> None:
    with pytest.raises(ImportRefusedError, match="older than the copy held"):
        judge(
            decoded(copy_of(generation=1_000)),
            copy_of(generation=2_000),
            held_since=NOW,
            max_age=MAX_AGE,
            now=NOW,
        )


def test_an_export_stuck_for_max_age_by_this_networks_clock_is_refused() -> None:
    held = copy_of(generation=1_000)
    since = NOW - MAX_AGE - dt.timedelta(seconds=1)
    with pytest.raises(ImportRefusedError, match="has not changed since"):
        judge(decoded(held), held, held_since=since, max_age=MAX_AGE, now=NOW)


def test_an_empty_export_is_refused_over_a_copy_with_clusters() -> None:
    empty = decoded(copy_of(generation=2_000, clusters=()))
    with pytest.raises(ImportRefusedError, match="lists no clusters"):
        judge(empty, copy_of(generation=1_000), held_since=NOW, max_age=MAX_AGE, now=NOW)
    assert judge(empty, None, held_since=None, max_age=MAX_AGE, now=NOW) is True


def test_an_export_not_fully_arrived_is_refused() -> None:
    series = samples_of(copy_of())
    series["site"] = series["site"][:1]
    partial = decode(series, network="network2")
    with pytest.raises(ImportRefusedError, match=r"incomplete .*site: declared 2, arrived 1"):
        judge(partial, None, held_since=None, max_age=MAX_AGE, now=NOW)


def _break_kv(copy: NetworkCopy) -> Decoded:
    series = samples_of(copy)
    series["cluster_document"] = [
        Sample({**s.labels, "data": "!!"}, s.value) if "kv" in s.labels["name"] else s
        for s in series["cluster_document"]
    ]
    return decode(series, network="network2")


def test_an_unreadable_item_keeps_the_copy_helds_or_is_skipped() -> None:
    held = copy_of(generation=1_000)
    kv_before = held.clusters[1]
    result = merged(_break_kv(copy_of(generation=2_000)), held)
    assert result.copy.generation == 2_000
    assert result.copy.clusters[1] == kv_before
    assert result.carried == ("cluster site1/ocp4-prod-mce-site1-a/ocp4-prod-kv-site1-az1-a",)
    first = merged(_break_kv(copy_of(generation=2_000)), None)
    assert [c.name for c in first.copy.clusters] == ["ocp4-prod-lark-site1"]
    assert first.skipped == ("cluster site1/ocp4-prod-mce-site1-a/ocp4-prod-kv-site1-az1-a",)


def test_an_item_the_export_no_longer_lists_is_gone() -> None:
    held = copy_of(generation=1_000)
    newer = replace(copy_of(generation=2_000), clusters=held.clusters[:1], policies=())
    result = merged(decoded(newer), held)
    assert [c.name for c in result.copy.clusters] == ["ocp4-prod-lark-site1"]
    assert result.copy.policies == ()
    assert result.carried == result.skipped == ()
