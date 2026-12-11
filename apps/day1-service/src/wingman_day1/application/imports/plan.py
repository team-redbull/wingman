"""What an import is: the picks, their status and checks, the files it writes, its result."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Final

from wingman_core.domain.errors import GitError
from wingman_core.domain.merge_request import MergeRequest
from wingman_day1.application.addon_installs import AddonInstalls
from wingman_day1.application.clusters import ClusterFile
from wingman_day1.application.drift import ClusterDrift
from wingman_day1.domain.addons import RequestedAddon
from wingman_day1.domain.cluster_header import Provenance
from wingman_day1.domain.cluster_text import with_header
from wingman_day1.domain.errors import InvalidInputError, UneditableFileError
from wingman_day1.domain.lockable_inputs import is_configs_lock
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.specs import ClusterSpec

MAX_IMPORT: Final = 50
"""Clusters per import: one review screen, and at most this many merge requests."""


class ImportStatus(StrEnum):
    """Whether a picked cluster can be imported into the flavor."""

    READY = "ready"
    """Not linked to a flavor: the import links it."""
    RELINK = "relink"
    """Linked to another flavor: imported only when the request says ``relink``."""
    LINKED = "linked"
    """Already linked to this flavor: nothing to import (sync it instead)."""
    REFUSED = "refused"
    """Its file cannot be linked safely; ``problems`` says why."""


@dataclass(frozen=True, slots=True)
class ImportPick:
    """A cluster picked for import, as the preview returned it."""

    ref: ClusterRef
    last_commit_id: str
    relink: bool = False


@dataclass(frozen=True, slots=True)
class ImportCandidate:
    """One picked cluster: whether it can be imported, and how it differs from the flavor."""

    cluster: ClusterFile
    status: ImportStatus
    drift: ClusterDrift
    problems: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class ImportPreview:
    """What importing the picked clusters into a flavor would do."""

    spec_name: str
    spec_version: str
    candidates: tuple[ImportCandidate, ...]
    warnings: tuple[str, ...]
    """About the flavor: locks that mean little on a cluster the flavor did not create."""


@dataclass(frozen=True, slots=True)
class ImportedCluster:
    """A picked cluster whose import merge request opened, and day2's answer for its add-ons."""

    cluster: ClusterRef
    merge_request: MergeRequest
    addons: AddonInstalls = field(default_factory=AddonInstalls)


@dataclass(frozen=True, slots=True)
class ImportFailure:
    """A picked cluster, checked like the others, whose merge request did not open.

    ``error`` is GitLab's answer. An ``AmbiguousWriteError`` means the MR may
    have opened: it is reported, never retried (ADR-0006). A cluster whose MR
    was not started, because GitLab did not answer for another one, has a
    ``GitUnavailableError`` saying so: nothing was sent for it.
    """

    cluster: ClusterRef
    error: GitError


@dataclass(frozen=True, slots=True)
class ImportResult:
    """One merge request per picked cluster: those opened and those not, each in pick order."""

    spec_name: str
    spec_version: str
    opened: tuple[ImportedCluster, ...]
    failed: tuple[ImportFailure, ...]


def positional_warnings(spec: ClusterSpec) -> list[str]:
    """Each lock on one nodepool position: on an imported file it is whichever nodepool is there."""
    return [
        f"{lock.path} locks one nodepool by position: on a cluster the flavor did not create it "
        f"compares the file's nodepool[{lock.path.segments[1]}] and the NodePools of its node "
        "type and suffix (ADR-0072), whichever that is"
        + ("; nodepools[*].configs compares every nodepool" if is_configs_lock(lock.path) else "")
        for lock in spec.locks()
        if lock.path.segments[0] == "nodepools" and not lock.is_rule
    ]


def _relinked_addons(cluster: ClusterFile, spec: ClusterSpec) -> tuple[RequestedAddon, ...]:
    """The add-on values requested before that the new flavor still lists, at its version."""
    listed = {str(a.key): a for a in spec.spec.day2.addons}
    return tuple(
        RequestedAddon(a.team, a.name, listed[str(a.key)].version, a.override_values)
        for a in cluster.provenance.requested_addons
        if str(a.key) in listed and a.override_values
    )


def require_picks(refs: Sequence[ClusterRef]) -> None:
    """At least one cluster, at most ``MAX_IMPORT``, none twice; else ``InvalidInputError``."""
    problems: list[str] = []
    if not refs:
        problems.append("clusters: pick at least one cluster")
    if len(refs) > MAX_IMPORT:
        problems.append(f"clusters: {len(refs)} picked; one import takes at most {MAX_IMPORT}")
    seen: set[ClusterRef] = set()
    for ref in refs:
        if ref in seen:
            problems.append(f"clusters: {ref.name} is picked twice")
        seen.add(ref)
    if problems:
        raise InvalidInputError("the clusters picked cannot be imported", problems)


def pick_status(
    cluster: ClusterFile, spec: ClusterSpec, *, relink: bool
) -> tuple[ImportStatus, list[str]]:
    """Whether ``cluster`` can be linked to ``spec``, and why not.

    A cluster on another flavor is re-linked only with ``relink``.
    """
    name, flavor = cluster.ref.name, spec.metadata.name
    linked = cluster.provenance.spec_name
    try:
        with_header(cluster.content, Provenance(flavor, spec.metadata.version))
    except UneditableFileError as exc:
        return ImportStatus.REFUSED, [f"{name}: {exc}: {'; '.join(exc.problems)}"]
    if linked == flavor:
        return ImportStatus.LINKED, [
            f"{name}: already follows flavor {flavor} "
            f"v{cluster.provenance.spec_version or '?'}; sync it instead"
        ]
    if linked:
        if relink:
            return ImportStatus.RELINK, []
        return ImportStatus.RELINK, [
            f"{name}: follows flavor {linked} v{cluster.provenance.spec_version or '?'}; "
            f"send relink: true to link it to {flavor} instead"
        ]
    return ImportStatus.READY, []


def linked_files(
    picks: Sequence[ImportPick],
    clusters: Sequence[ClusterFile],
    spec: ClusterSpec,
    *,
    flavor: str,
    version: str,
) -> list[str]:
    """Each picked file with the flavor's header, in pick order.

    Raises ``InvalidInputError`` naming every pick that cannot be imported:
    refused, already on the flavor, or on another one without ``relink``.
    """
    problems: list[str] = []
    contents: list[str] = []
    for pick, cluster in zip(picks, clusters, strict=True):
        status, found = pick_status(cluster, spec, relink=pick.relink)
        if (
            status is ImportStatus.REFUSED
            or status is ImportStatus.LINKED
            or (status is ImportStatus.RELINK and not pick.relink)
        ):
            problems += found
            continue
        provenance = Provenance(flavor, version, _relinked_addons(cluster, spec))
        contents.append(with_header(cluster.content, provenance))
    if problems:
        raise InvalidInputError(f"these clusters cannot be imported into flavor {flavor}", problems)
    return contents
