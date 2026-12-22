"""The export's series and back (ADR-0081): the newest generation, counted, bad items told."""

from __future__ import annotations

from dataclasses import replace

import pytest

from wingman_day1.domain.handoff.decode import HandoffError, decode
from wingman_day1.domain.handoff.families import (
    FAMILIES,
    PLAIN_FAMILIES,
    PROBLEM_CHARS,
    RESERVED,
    Sample,
    encode,
)
from wingman_day1.infrastructure.fakes.network_series import example_copy, samples_of


def test_a_copy_round_trips_through_its_series() -> None:
    copy = example_copy(site_prefix="f")
    decoded = decode(samples_of(copy, chunk_chars=256), network="network2")
    assert decoded.complete, decoded.missing()
    assert decoded.generation == copy.generation
    assert (decoded.strip_prefix, decoded.site_prefix) == ("ocp4-", "f")
    assert sorted(decoded.clusters, key=lambda c: c.name) == sorted(
        copy.clusters, key=lambda c: c.name
    )
    assert (decoded.flavors, decoded.policies, decoded.files) == (
        copy.flavors,
        copy.policies,
        copy.files,
    )
    assert decoded.sites == copy.sites
    assert all(not names for names in decoded.unreadable.values())


def test_two_encodes_of_one_copy_are_byte_identical() -> None:
    assert encode(example_copy()) == encode(example_copy())


def test_no_family_uses_a_label_a_scrape_or_the_bridge_sets() -> None:
    every = {**FAMILIES, **PLAIN_FAMILIES}
    assert all(not set(labels) & RESERVED for labels in every.values())


def test_a_problem_is_a_series_for_dashboards_that_no_count_holds() -> None:
    """Each reason once: two that differ only past the longest text sent would be one series."""
    lark = example_copy().clusters[0]
    long = "x" * PROBLEM_CHARS
    said = (("", long + "1"), ("", long + "2"), ("small", "Ready=False"))
    series = samples_of(example_copy(clusters=(replace(lark, reasons=said),)))
    assert [(s.labels["node_pool"], s.labels["problem"]) for s in series["cluster_problem"]] == [
        ("", long),
        ("small", "Ready=False"),
    ]
    del series["cluster_problem"]
    assert decode(series, network="network2").complete, "an importer does not miss them"


def test_the_counts_travel_in_the_info_sample() -> None:
    [info] = samples_of(example_copy())["info"]
    assert info.labels["clusters"] == "2"
    assert info.labels["format"] == "1"
    assert info.value == example_copy().generation


def test_only_the_newest_generation_is_kept() -> None:
    old = samples_of(example_copy(generation=1_000))
    new = samples_of(example_copy(generation=2_000, clusters=example_copy().clusters[:1]))
    mixed = {family: old[family] + new[family] for family in old}
    decoded = decode(mixed, network="network2")
    assert decoded.generation == 2_000
    assert [c.name for c in decoded.clusters] == ["ocp4-prod-lark-site1"]
    assert decoded.complete


def test_an_export_still_arriving_is_incomplete() -> None:
    series = samples_of(example_copy())
    series["cluster_document"] = series["cluster_document"][:-1]
    decoded = decode(series, network="network2")
    assert not decoded.complete
    assert any(line.startswith("cluster_document: declared") for line in decoded.missing())


def test_no_info_or_another_format_is_no_export() -> None:
    series = samples_of(example_copy())
    with pytest.raises(HandoffError, match="no wingman_export_info series for network2"):
        decode({**series, "info": []}, network="network2")
    [info] = series["info"]
    other = Sample({**info.labels, "format": "2"}, info.value)
    with pytest.raises(HandoffError, match=r"exports format \['2'\]"):
        decode({**series, "info": [other]}, network="network2")


def test_a_document_that_does_not_read_is_told_not_fatal() -> None:
    series = samples_of(example_copy())
    broken = [
        Sample({**s.labels, "data": "!!"}, s.value)
        if s.labels["name"].startswith("ocp4-prod-kv")
        else s
        for s in series["cluster_document"]
    ]
    decoded = decode({**series, "cluster_document": broken}, network="network2")
    assert decoded.complete
    assert [c.name for c in decoded.clusters] == ["ocp4-prod-lark-site1"]
    assert decoded.unreadable["cluster"] == {"site1/ocp4-prod-mce-site1-a/ocp4-prod-kv-site1-az1-a"}
    assert len(decoded.listed) == 2


def test_a_cluster_listed_twice_is_unreadable() -> None:
    series = samples_of(example_copy())
    lark = series["cluster"][0]
    twin = Sample({**lark.labels, "drift": "drifted"}, lark.value)
    decoded = decode({**series, "cluster": [*series["cluster"], twin]}, network="network2")
    assert "ocp4-prod-lark-site1" not in [c.name for c in decoded.clusters]
    assert "site1/ocp4-prod-mce-site1-a/ocp4-prod-lark-site1" in decoded.unreadable["cluster"]
