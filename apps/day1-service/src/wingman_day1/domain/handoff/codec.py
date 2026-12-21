r"""A JSON document as label values, deterministically (ADR-0081, server-scan's ADR-0079).

``pack`` is ``base64(gzip(json, mtime=0))`` with sorted keys: an equal value
packs to the same text every time, so an unchanged document stays the same
series scrape after scrape. Standard base64 with padding has no ``\``, ``"``
or newline, so the text needs no escaping in the Prometheus text format.
``slices`` splits it into ``data`` labels of at most ``chunk_chars``
characters (Cortex and Mimir refuse label values over 2048 by default);
``joined`` puts them back and refuses parts that disagree.
"""

from __future__ import annotations

import base64
import binascii
import gzip
import json
import zlib
from collections.abc import Mapping, Sequence
from typing import Final

DEFAULT_CHUNK_CHARS: Final = 2000
"""The longest ``data`` label: under the 2048 Cortex and Mimir accept by default."""
MAX_UNPACKED_BYTES: Final = 8 * 1024 * 1024
"""Another install's data is input: a document inflating past this is refused."""


class UnreadableError(ValueError):
    """A packed document whose parts disagree, or that does not unpack to JSON."""


def pack(value: object) -> str:
    """``value`` as sorted, compact JSON, gzipped with no timestamp and base64-encoded."""
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    return base64.b64encode(gzip.compress(raw, mtime=0)).decode("ascii")


def unpack(text: str) -> object:
    """``pack``'s text back as JSON; ``UnreadableError`` for anything else or too large."""
    try:
        compressed = base64.b64decode(text, validate=True)
        inflater = zlib.decompressobj(wbits=31)
        raw = inflater.decompress(compressed, MAX_UNPACKED_BYTES + 1)
    except (binascii.Error, zlib.error) as exc:
        raise UnreadableError(f"not packed JSON: {exc}") from exc
    if len(raw) > MAX_UNPACKED_BYTES:
        raise UnreadableError(f"inflates to more than {MAX_UNPACKED_BYTES} bytes")
    if not inflater.eof or inflater.unused_data:
        raise UnreadableError("not one complete gzip stream")
    try:
        return json.loads(raw)
    except (ValueError, RecursionError) as exc:
        raise UnreadableError(f"not JSON: {exc}") from exc


def slices(packed: str, chunk_chars: int = DEFAULT_CHUNK_CHARS) -> list[str]:
    """``packed`` in consecutive slices of at most ``chunk_chars``; one empty slice for ``""``."""
    return [packed[i : i + chunk_chars] for i in range(0, len(packed), chunk_chars)] or [""]


def count(value: str | None) -> int:
    """A count label as a number; -1 when absent or not a whole number (never "arrived")."""
    return int(value) if value and value.isascii() and value.isdigit() else -1


def joined(parts: Sequence[Mapping[str, str]]) -> str:
    """One document's ``data`` labels joined in ``part`` order.

    Each mapping is one series' labels. ``UnreadableError`` when the series
    disagree on ``parts``, repeat a ``part``, or are not exactly ``0..parts-1``.
    """
    totals = {labels.get("parts") for labels in parts}
    total = count(totals.pop()) if len(totals) == 1 else -1
    by_index: dict[int, str] = {}
    for labels in parts:
        index = count(labels.get("part"))
        if index in by_index:
            raise UnreadableError(f"part {index} twice")
        by_index[index] = labels.get("data", "")
    if total < 1 or len(by_index) != total or not all(0 <= i < total for i in by_index):
        raise UnreadableError(f"{len(by_index)} distinct parts, expected 0..{total - 1}")
    return "".join(by_index[i] for i in range(total))


def unpack_object(parts: Sequence[Mapping[str, str]]) -> dict[str, object]:
    """The JSON object one document's series carry; ``UnreadableError`` for anything else."""
    value = unpack(joined(parts))
    if not isinstance(value, dict):
        raise UnreadableError("not a JSON object")
    return value
