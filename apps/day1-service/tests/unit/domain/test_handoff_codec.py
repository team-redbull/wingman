"""A document as label values (ADR-0081): deterministic, split and joined back, refused when bad."""

from __future__ import annotations

import base64
import gzip

import pytest

from wingman_day1.domain.handoff.codec import (
    MAX_UNPACKED_BYTES,
    UnreadableError,
    joined,
    pack,
    slices,
    unpack,
    unpack_object,
)

DOCUMENT = {
    "file": {"path": "sites/site1/x.yaml", "text": 'owner:\n  merkaz: "1"\n# "quotes" \\ é'},
    "drift": {"state": "in_sync", "value_drift": []},
    "addons": None,
}


def _parts(packed: str, chunk: int) -> list[dict[str, str]]:
    pieces = slices(packed, chunk)
    return [{"part": str(i), "parts": str(len(pieces)), "data": p} for i, p in enumerate(pieces)]


def test_an_equal_value_packs_to_the_same_text_whatever_its_key_order() -> None:
    reordered = dict(reversed(list(DOCUMENT.items())))
    assert pack(DOCUMENT) == pack(reordered) == pack(DOCUMENT)


def test_packed_text_needs_no_escaping_in_the_text_format() -> None:
    packed = pack(DOCUMENT)
    assert not set(packed) & {"\\", '"', "\n"}


@pytest.mark.parametrize("chunk", [256, 300, 2000, 100_000])
def test_a_document_round_trips_at_every_chunk_size(chunk: int) -> None:
    big = {**DOCUMENT, "versions": {str(i): "x" * 50 + str(i) for i in range(200)}}
    parts = _parts(pack(big), chunk)
    assert all(len(p["data"]) <= chunk for p in parts)
    assert unpack_object(list(reversed(parts))) == big


@pytest.mark.parametrize(
    "parts",
    [
        [{"part": "0", "parts": "2", "data": "a"}],
        [{"part": "0", "parts": "2", "data": "a"}, {"part": "1", "parts": "3", "data": "b"}],
        [{"part": "0", "parts": "1", "data": "a"}, {"part": "0", "parts": "1", "data": "a"}],
        [{"part": "x", "parts": "1", "data": "a"}],
        [],
    ],
)
def test_parts_that_disagree_are_unreadable(parts: list[dict[str, str]]) -> None:
    with pytest.raises(UnreadableError):
        joined(parts)


def test_text_that_is_not_one_packed_json_value_is_unreadable() -> None:
    two_streams = base64.b64encode(gzip.compress(b"{}", mtime=0) * 2).decode()
    not_json = base64.b64encode(gzip.compress(b"{nope", mtime=0)).decode()
    for text in ("not base64!", two_streams, not_json):
        with pytest.raises(UnreadableError):
            unpack(text)
    with pytest.raises(UnreadableError, match="not a JSON object"):
        unpack_object(_parts(pack([1, 2]), 2000))


def test_a_document_inflating_past_the_cap_is_refused() -> None:
    bomb = base64.b64encode(gzip.compress(b'"' + b"a" * (MAX_UNPACKED_BYTES + 10) + b'"')).decode()
    with pytest.raises(UnreadableError, match="inflates"):
        unpack(bomb)
