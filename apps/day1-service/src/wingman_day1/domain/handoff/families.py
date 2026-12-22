"""The export's series (ADR-0081): names, labels and values are a contract between installs.

Every family is a gauge whose value is the export's generation, so a reader
keeps exactly the newest scrape. The counts travel in the ``info`` sample with
the generation, so a reader never pairs a new generation with an old count.
No label is one a scrape or the bridge sets (``job``, ``instance``,
``namespace``, ``pod``, ``cluster``, ``network``). A new label or family is
ignored by an older reader; changing a label's meaning or removing one
needs ``FORMAT`` bumped and both networks upgraded, the importer first.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from wingman_day1.domain.handoff.codec import DEFAULT_CHUNK_CHARS, pack, slices
from wingman_day1.domain.handoff.content import CLUSTER_FACTS, NetworkCopy

FORMAT: Final = "1"
PREFIX: Final = "wingman_export_"
PARTS: Final = ("part", "parts", "data")
RESERVED: Final = frozenset({"job", "instance", "namespace", "pod", "cluster", "network"})
"""Labels a scrape or the bridge sets: no family uses one."""

COUNTED: Final = {
    "clusters": "cluster",
    "sites": "site",
    "cluster_documents": "cluster_document",
    "flavor_documents": "flavor_document",
    "policy_documents": "policy_document",
    "file_documents": "file_document",
}
"""``info``'s count labels, and the family each counts the series of."""

FAMILIES: Final[Mapping[str, tuple[str, ...]]] = {
    "info": ("format", *COUNTED, "strip_prefix", "site_prefix"),
    "cluster": ("name", "site", "mce", *CLUSTER_FACTS),
    "cluster_document": ("name", "site", "mce", *PARTS),
    "flavor_document": ("flavor", *PARTS),
    "policy_document": ("policy", *PARTS),
    "file_document": ("repo", "path", *PARTS),
    "site": ("site", "mce"),
}
"""Each family an importer reads (without ``PREFIX``) and its labels, in order."""

PLAIN_FAMILIES: Final[Mapping[str, tuple[str, ...]]] = {
    "cluster_problem": ("name", "site", "mce", "node_pool", "problem"),
}
"""Families for dashboards and alerts alone: no importer reads them, no count holds them."""

PROBLEM_CHARS: Final = 500
"""The longest problem text a series carries; the cluster's document has it whole."""

HELP: Final[Mapping[str, str]] = {
    "info": "Wingman's export (ADR-0081): format and series counts; value: generation (Unix ms).",
    "cluster": "One cluster file and its facts; value: the export's generation.",
    "cluster_document": "One part of a cluster's packed file, drift, add-ons; value: generation.",
    "flavor_document": "One part of a flavor's packed file and older versions; value: generation.",
    "policy_document": "One part of a policy's packed file and status; value: generation.",
    "file_document": "One part of a supporting file, packed; value: generation.",
    "site": "One site and MCE folder of the day1 repo; value: generation.",
    "cluster_problem": "One reason a cluster is not healthy, live; value: generation.",
}


@dataclass(frozen=True, slots=True)
class Sample:
    """One series of a family: its labels and its value."""

    labels: Mapping[str, str]
    value: float


@dataclass(frozen=True, slots=True)
class Family:
    """One family's series, ready to render: label values in the order of ``labels``."""

    name: str
    help: str
    labels: tuple[str, ...]
    series: tuple[tuple[tuple[str, ...], float], ...]


def _documents(
    keyed: Iterable[tuple[tuple[str, ...], object]], chunk_chars: int
) -> list[tuple[str, ...]]:
    """Each document's identity labels followed by its ``part``, ``parts`` and ``data``."""
    rows: list[tuple[str, ...]] = []
    for key, document in keyed:
        parts = slices(pack(document), chunk_chars)
        rows.extend((*key, str(i), str(len(parts)), data) for i, data in enumerate(parts))
    return rows


def _cluster_rows(copy: NetworkCopy) -> list[tuple[str, ...]]:
    return [
        (c.name, c.site, c.mce, *(c.facts.get(f, "") for f in CLUSTER_FACTS)) for c in copy.clusters
    ]


def _problem_rows(copy: NetworkCopy) -> list[tuple[str, ...]]:
    """One row per reason, each once: two alike to the last character sent would be one series."""
    return list(
        dict.fromkeys(
            (c.name, c.site, c.mce, node_pool, problem[:PROBLEM_CHARS])
            for c in copy.clusters
            for node_pool, problem in c.reasons
        )
    )


def encode(copy: NetworkCopy, *, chunk_chars: int = DEFAULT_CHUNK_CHARS) -> list[Family]:
    """Every family of ``copy``, each series' value its generation."""
    rows: dict[str, Sequence[tuple[str, ...]]] = {
        "cluster": _cluster_rows(copy),
        "cluster_document": _documents(
            (((c.name, c.site, c.mce), c.document()) for c in copy.clusters), chunk_chars
        ),
        "flavor_document": _documents(
            (((f.name,), f.document()) for f in copy.flavors), chunk_chars
        ),
        "policy_document": _documents(
            (((p.name,), p.document()) for p in copy.policies), chunk_chars
        ),
        "file_document": _documents(
            (((f.repo, f.file.path), f.document()) for f in copy.files), chunk_chars
        ),
        "site": list(copy.sites),
        "cluster_problem": _problem_rows(copy),
    }
    counts = (str(len(rows[family])) for family in COUNTED.values())
    rows["info"] = [(FORMAT, *counts, copy.strip_prefix, copy.site_prefix)]
    value = float(copy.generation)
    return [
        Family(
            name=name,
            help=HELP[name],
            labels=labels,
            series=tuple((row, value) for row in rows[name]),
        )
        for name, labels in {**FAMILIES, **PLAIN_FAMILIES}.items()
    ]
