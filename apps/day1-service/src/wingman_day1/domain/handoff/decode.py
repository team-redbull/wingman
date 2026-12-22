"""Another network's series read back, its newest generation only (ADR-0081).

A series whose value is not the newest ``info`` generation is an older
scrape's and is dropped. Every family's series of that generation are
counted against what ``info`` declares; the caller refuses an export that has
not fully arrived. A document whose parts disagree or do not unpack, or a
cluster listed twice, is reported as unreadable, never a failed import: the
importer carries the copy it holds of that item, or skips it.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field

from wingman_day1.domain.handoff.codec import UnreadableError, count, unpack_object
from wingman_day1.domain.handoff.content import (
    CLUSTER_FACTS,
    ClusterItem,
    ClusterKey,
    FileItem,
    FlavorItem,
    PolicyItem,
)
from wingman_day1.domain.handoff.families import COUNTED, FORMAT, PREFIX, Sample


class HandoffError(Exception):
    """The series are not one install's export this release reads."""


@dataclass(frozen=True, slots=True)
class Decoded:
    """One export as read, with what did not read."""

    generation: int
    strip_prefix: str
    site_prefix: str
    declared: Mapping[str, int]
    """Series per family that ``info`` declares (-1 when unreadable)."""
    arrived: Mapping[str, int]
    """Series per family of this generation that arrived."""
    clusters: tuple[ClusterItem, ...] = ()
    listed: tuple[ClusterKey, ...] = ()
    """Every cluster the ``cluster`` family lists, readable or not, in its order."""
    flavors: tuple[FlavorItem, ...] = ()
    policies: tuple[PolicyItem, ...] = ()
    files: tuple[FileItem, ...] = ()
    sites: tuple[tuple[str, str], ...] = ()
    unreadable: Mapping[str, frozenset[str]] = field(default_factory=dict)
    """Per kind (``cluster``, ``flavor``, ``policy``, ``file``), the items that did not read."""

    @property
    def complete(self) -> bool:
        """Whether every family's declared series arrived."""
        return all(self.arrived.get(f, 0) == self.declared.get(f, -1) for f in COUNTED.values())

    def missing(self) -> list[str]:
        """``<family>: declared N, arrived M`` for each family that has not fully arrived."""
        return [
            f"{family}: declared {self.declared.get(family, -1)}, "
            f"arrived {self.arrived.get(family, 0)}"
            for family in COUNTED.values()
            if self.arrived.get(family, 0) != self.declared.get(family, -1)
        ]


def _current(samples: Sequence[Sample], generation: int) -> list[Sample]:
    return [s for s in samples if round(s.value) == generation]


def _grouped(
    samples: Sequence[Sample], key: Callable[[Mapping[str, str]], tuple[str, ...] | None]
) -> dict[tuple[str, ...], list[Mapping[str, str]]]:
    """Each document's series, by its identity labels; series without one are dropped."""
    found: dict[tuple[str, ...], list[Mapping[str, str]]] = defaultdict(list)
    for s in samples:
        if (k := key(s.labels)) is not None:
            found[k].append(s.labels)
    return found


def _documents(
    samples: Sequence[Sample], key: Callable[[Mapping[str, str]], tuple[str, ...] | None]
) -> tuple[dict[tuple[str, ...], dict[str, object]], set[tuple[str, ...]]]:
    """Each readable document by its identity, and the identities that did not read."""
    found: dict[tuple[str, ...], dict[str, object]] = {}
    unreadable: set[tuple[str, ...]] = set()
    for k, parts in _grouped(samples, key).items():
        try:
            found[k] = unpack_object(parts)
        except UnreadableError:
            unreadable.add(k)
    return found, unreadable


def _named(label: str) -> Callable[[Mapping[str, str]], tuple[str, ...] | None]:
    return lambda labels: (labels[label],) if labels.get(label) else None


def _cluster_key(labels: Mapping[str, str]) -> tuple[str, ...] | None:
    name, site = labels.get("name"), labels.get("site")
    return (site, labels.get("mce", ""), name) if name and site else None


def _file_key(labels: Mapping[str, str]) -> tuple[str, ...] | None:
    repo, path = labels.get("repo"), labels.get("path")
    return (repo, path) if repo and path else None


def _info(series: Mapping[str, Sequence[Sample]], network: str) -> tuple[int, Mapping[str, str]]:
    infos = series.get("info", ())
    if not infos:
        raise HandoffError(
            f"no {PREFIX}info series for {network}: is NETWORK_EXPORT_ENABLED on there, and is "
            "/export/metrics scraped and forwarded here?"
        )
    generation = round(max(s.value for s in infos))
    newest = _current(infos, generation)
    info = next((s for s in newest if s.labels.get("format") == FORMAT), None)
    if info is None:
        formats = sorted({s.labels.get("format", "") for s in newest})
        raise HandoffError(f"{network} exports format {formats}, this release reads {FORMAT}")
    return generation, info.labels


def _clusters(
    samples: Sequence[Sample], documents: Mapping[tuple[str, ...], dict[str, object]]
) -> tuple[list[ClusterItem], list[ClusterKey], set[str]]:
    """The readable clusters, every cluster listed, and the ones that did not read."""
    by_key: dict[ClusterKey, list[Sample]] = defaultdict(list)
    for s in samples:
        if (k := _cluster_key(s.labels)) is not None:
            by_key[(k[0], k[1], k[2])].append(s)
    items: list[ClusterItem] = []
    unreadable: set[str] = set()
    for key, found in by_key.items():
        document = documents.get(key)
        if len(found) > 1 or document is None:
            unreadable.add("/".join(key))
            continue
        facts = {f: v for f in CLUSTER_FACTS if (v := found[0].labels.get(f))}
        try:
            items.append(ClusterItem.of(key, facts, document))
        except UnreadableError:
            unreadable.add("/".join(key))
    return items, list(by_key), unreadable


def _items[T](
    documents: Mapping[tuple[str, ...], dict[str, object]],
    unreadable: set[tuple[str, ...]],
    build: Callable[[tuple[str, ...], dict[str, object]], T],
) -> tuple[list[T], set[str]]:
    items: list[T] = []
    bad = {"/".join(k) for k in unreadable}
    for k, document in sorted(documents.items()):
        try:
            items.append(build(k, document))
        except UnreadableError:
            bad.add("/".join(k))
    return items, bad


def decode(series: Mapping[str, Sequence[Sample]], *, network: str) -> Decoded:
    """Read ``series`` (by family, without ``PREFIX``) back as one export of ``network``.

    ``HandoffError`` when there is no export at all, or its newest generation
    is another format. Check ``complete`` before using what it holds.
    """
    generation, info = _info(series, network)
    current = {family: _current(series.get(family, ()), generation) for family in COUNTED.values()}
    cluster_docs, bad_clusters = _documents(current["cluster_document"], _cluster_key)
    clusters, listed, unread_clusters = _clusters(current["cluster"], cluster_docs)
    flavor_docs, bad_flavors = _documents(current["flavor_document"], _named("flavor"))
    flavors, unread_flavors = _items(flavor_docs, bad_flavors, lambda k, d: FlavorItem.of(k[0], d))
    policy_docs, bad_policies = _documents(current["policy_document"], _named("policy"))
    policies, unread_policies = _items(
        policy_docs, bad_policies, lambda k, d: PolicyItem.of(k[0], d)
    )
    file_docs, bad_files = _documents(current["file_document"], _file_key)
    files, unread_files = _items(file_docs, bad_files, lambda k, d: FileItem.of(k[0], d))
    sites = sorted(
        {
            (s.labels["site"], s.labels.get("mce", ""))
            for s in current["site"]
            if s.labels.get("site")
        }
    )
    return Decoded(
        generation=generation,
        strip_prefix=info.get("strip_prefix", ""),
        site_prefix=info.get("site_prefix", ""),
        declared={family: count(info.get(label)) for label, family in COUNTED.items()},
        arrived={family: len(samples) for family, samples in current.items()},
        clusters=tuple(clusters),
        listed=tuple(listed),
        flavors=tuple(flavors),
        policies=tuple(policies),
        files=tuple(files),
        sites=tuple(sites),
        unreadable={
            "cluster": frozenset(unread_clusters | {"/".join(k) for k in bad_clusters}),
            "flavor": frozenset(unread_flavors),
            "policy": frozenset(unread_policies),
            "file": frozenset(unread_files),
        },
    )
