"""An authoring MR's plan: the leaves it compares and what changes, key by key."""

from __future__ import annotations

from wingman_day2.application.authoring.plan import KeyChange, flatten, key_changes


def test_flatten_dots_every_leaf_and_keeps_an_empty_mapping() -> None:
    values = {"a": {"b": 1, "c": {}, "d": {"e": [1, 2]}}, "f": None, 1: "x"}
    assert flatten(values) == {"a.b": 1, "a.c": {}, "a.d.e": [1, 2], "f": None, "1": "x"}


def test_flatten_of_no_mapping_is_empty() -> None:
    assert flatten({}) == {}
    assert flatten("text") == {}


def test_key_changes_lists_each_leaf_that_moves_in_key_order() -> None:
    before: dict[str, object] = {"image": {"tag": "1.0", "pull": "Always"}, "gone": 1, "same": [1]}
    after: dict[str, object] = {
        "image": {"tag": "1.1", "pull": "Always"},
        "added": True,
        "same": [1],
    }
    assert key_changes("values", before, after) == [
        KeyChange("values", "added", None, True),
        KeyChange("values", "gone", 1, None),
        KeyChange("values", "image.tag", "1.0", "1.1"),
    ]


def test_a_null_after_is_helms_delete_of_the_charts_default() -> None:
    (change,) = key_changes("deploy", {"path": "helm"}, {"path": None})
    assert change == KeyChange("deploy", "path", "helm", None, after_null=True)
    # A key that is absent after is not a null: it was only not set.
    (gone,) = key_changes("deploy", {"path": "helm"}, {})
    assert gone.after_null is False


def test_nothing_moves_when_the_values_are_the_same() -> None:
    assert key_changes("values", {"a": {"b": 1}}, {"a": {"b": 1}}) == []
