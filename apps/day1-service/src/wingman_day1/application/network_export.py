"""What this network exports for the bridge (ADR-0081): the files and measures its pages read.

Every read is one the pages already make, through the same caches (ADR-0011,
ADR-0035): the cluster files and their last changes, every cluster's drift,
day2's answer about each cluster's add-ons, each cluster's live status (with
``CLUSTER_STATUS_ENABLED``), the flavors' files, the policies' files and the
supporting files. A flavor's older versions are found in its
file's history once and kept for good: a saved version never changes
(ADR-0044). The routes turn this into the export's documents, the drift and
the policies in their API shapes.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import EntryKind, RepoPath
from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.application.clusters import ClusterFile, ClusterService
from wingman_day1.application.drift import ClusterDrift, DriftService
from wingman_day1.application.export_status import export_statuses
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.status import StatusService
from wingman_day1.application.tree import Day1Tree
from wingman_day1.domain import paths
from wingman_day1.domain.errors import Day2UnavailableError, InvalidSpecError
from wingman_day1.domain.handoff.content import CLUSTER_FACTS, FileDoc, FileItem, FlavorItem
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.specs import parse_spec
from wingman_day1.domain.status import LiveStatus, live_phase
from wingman_day1.ports.day2 import Day2Charts
from wingman_day1.ports.repos import RepoReads

MAX_CONCURRENCY: Final = 16
VERSION_HISTORY: Final = 100
"""Commits of a flavor's file searched for an older version, as the flavor catalog does."""
DAY1_REPO: Final = "day1"
SPECS_REPO: Final = "specs"


@dataclass(frozen=True, slots=True)
class ExportedCluster:
    """A cluster file, its drift, day2's answer about its add-ons and its live status."""

    cluster: ClusterFile
    drift: ClusterDrift | None
    addons: dict[str, object] | None
    addons_error: str | None
    status: LiveStatus | None
    """``None`` when this install does not read the MCEs."""
    facts: Mapping[str, str]


@dataclass(frozen=True, slots=True)
class ExportReads:
    """Everything one export carries, read once."""

    generation: int
    """Unix milliseconds by this network's clock when it was read: the export's id."""
    strip_prefix: str
    """``DAY1_CLUSTER_NAME_STRIP_PREFIX``: how this network's file stems name HostedClusters."""
    site_prefix: str
    """``NETWORK_SITE_PREFIX``: what this network's names put before the site."""
    clusters: tuple[ExportedCluster, ...]
    flavors: tuple[FlavorItem, ...]
    policies: Mapping[str, FileDoc]
    files: tuple[FileItem, ...]
    sites: tuple[tuple[str, str], ...]


def facts(
    cluster: ClusterFile, drift: ClusterDrift | None, status: LiveStatus | None = None
) -> dict[str, str]:
    """``CLUSTER_FACTS`` of a cluster, the empty ones left out (an empty label is an absent one)."""
    values = cluster.values
    owner = values.owner if values and values.owner else {}
    pools = values.nodepools if values else ()
    found = {
        "kind": cluster.ref.kind.value,
        "env": cluster.naming.env.value if cluster.naming.env else "",
        "mastertag": (values.mastertag or "") if values else "",
        "owner_merkaz": str(owner.get("merkaz", "")),
        "owner_anaf": str(owner.get("anaf", "")),
        "owner_mador": str(owner.get("mador", "")),
        "flavor": cluster.provenance.spec_name or "",
        "flavor_version": cluster.provenance.spec_version or "",
        "drift": drift.state.value if drift else "",
        "nodepools": str(len(pools)),
        "nodes": str(sum(p.replicas or 0 for p in pools)),
    }
    if status is not None:
        ready = sum(p.ready_replicas for p in status.node_pools)
        found |= {
            "status": live_phase(status).value,
            "ocp_version": status.ocp_version or "",
            "nodes_ready": str(ready) if status.node_pools else "",
        }
    return {name: found[name] for name in CLUSTER_FACTS if found.get(name)}


class NetworkExport:
    """Reads what the export carries."""

    def __init__(
        self,
        clusters: ClusterService,
        drift: DriftService,
        sites: SiteCatalog,
        day1: RepoReads,
        specs: RepoReads,
        charts: Day2Charts | None,
        *,
        specs_root: str,
        naming: HostedClusterNaming,
        status: StatusService | None = None,
        clock: Clock = system_clock,
    ) -> None:
        """Read as the pages do; ``charts`` is day2, ``status`` the MCEs (``None``: not asked)."""
        self._clusters = clusters
        self._drift = drift
        self._sites = sites
        self._day1 = day1
        self._specs = specs
        self._charts = charts
        self._root = specs_root
        self._naming = naming
        self._status = status
        self._clock = clock
        self._versions: dict[tuple[str, str], str] = {}
        """Older versions' texts found in history: kept for good, a version never changes."""
        self._missing: dict[tuple[str, str], str] = {}
        """Versions history did not have, by the commit the file was read at then."""

    async def reads(self) -> ExportReads:
        """One read of everything the export carries."""
        generation = round(self._clock().timestamp() * 1000)
        clusters, drifts, tree = await asyncio.gather(
            self._clusters.clusters(), self._drift.summary(), self._sites.tree()
        )
        by_ref = {d.ref: d for d in drifts}
        exported, flavors, policies, files = await asyncio.gather(
            self._exported(clusters, by_ref, tree),
            self._flavors(clusters),
            self._policies(),
            self._files(tree),
        )
        sites = [(site, mce) for site, mce in tree.mces]
        sites += [(site, "") for site in tree.sites if all(s != site for s, _ in tree.mces)]
        return ExportReads(
            generation,
            self._naming.strip_prefix,
            self._naming.site_prefix,
            exported,
            flavors,
            policies,
            files,
            tuple(sorted(sites)),
        )

    async def _exported(
        self,
        clusters: Sequence[ClusterFile],
        drifts: Mapping[ClusterRef, ClusterDrift],
        tree: Day1Tree,
    ) -> tuple[ExportedCluster, ...]:
        limit = asyncio.Semaphore(MAX_CONCURRENCY)

        async def addons(ref: ClusterRef) -> tuple[dict[str, object] | None, str | None]:
            if self._charts is None:
                return None, "day2 is not asked by this install"
            async with limit:
                try:
                    return await self._charts.charts(ref), None
                except Day2UnavailableError as exc:
                    return None, str(exc)

        async def statuses() -> dict[ClusterRef, LiveStatus]:
            return await export_statuses(self._status, clusters, tree) if self._status else {}

        by_ref, answers = await asyncio.gather(
            statuses(), asyncio.gather(*(addons(c.ref) for c in clusters))
        )
        exported: list[ExportedCluster] = []
        for cluster, (found, error) in zip(clusters, answers, strict=True):
            drift, status = drifts.get(cluster.ref), by_ref.get(cluster.ref)
            about = facts(cluster, drift, status)
            exported.append(ExportedCluster(cluster, drift, found, error, status, about))
        return tuple(exported)

    async def _file(self, repo: RepoReads, path: RepoPath) -> FileDoc | None:
        """A file with its own last change; ``None`` when it does not exist."""
        try:
            content, last = await asyncio.gather(repo.read(path), repo.last_change(path))
        except NotFoundError:
            return None
        return FileDoc(str(path), content.content, last)

    async def _named(self, repo: RepoReads, folder: RepoPath, suffix: str) -> list[str]:
        """The ``<name><suffix>`` files of a folder, by name; none without the folder."""
        try:
            entries = await repo.tree(folder)
        except NotFoundError:
            return []
        return sorted(
            e.name.removesuffix(suffix)
            for e in entries
            if e.kind is EntryKind.FILE and e.name.endswith(suffix)
        )

    async def _policies(self) -> dict[str, FileDoc]:
        names = await self._named(self._day1, paths.POLICIES, paths.POLICY_SUFFIX)
        docs = await asyncio.gather(*(self._file(self._day1, paths.policy_file(n)) for n in names))
        return {name: doc for name, doc in zip(names, docs, strict=True) if doc is not None}

    async def _files(self, tree: Day1Tree) -> tuple[FileItem, ...]:
        """The specs' shared template, and what the MCEs' page reads of each MCE.

        That is its ``values.yaml``, its ``version.yaml``, and the name (no
        text) of each file in its ``hostedClusters/`` that is not a cluster.
        """
        wanted = [(SPECS_REPO, self._specs, paths.TEMPLATE_FILE)]
        for site, mce in tree.mces:
            wanted.append((DAY1_REPO, self._day1, paths.mce_values(site, mce)))
            wanted.append((DAY1_REPO, self._day1, paths.mce_version(site, mce)))
        docs = await asyncio.gather(*(self._file(repo, path) for _, repo, path in wanted))
        found = [FileItem(key, doc) for (key, _, _), doc in zip(wanted, docs, strict=True) if doc]
        strays = [
            FileItem(DAY1_REPO, FileDoc(str(paths.hosted_clusters_dir(site, mce).child(name)), ""))
            for site, mce in tree.mces
            for name in tree.stray_files(site, mce)
        ]
        return (*found, *strays)

    async def _flavors(self, clusters: Sequence[ClusterFile]) -> tuple[FlavorItem, ...]:
        """Each flavor's file, with the text of every older version a cluster is on."""
        names = await self._named(self._specs, RepoPath(self._root), paths.SPEC_SUFFIX)
        used: dict[str, set[str]] = {}
        for c in clusters:
            if c.provenance.spec_name and c.provenance.spec_version:
                used.setdefault(c.provenance.spec_name, set()).add(c.provenance.spec_version)
        flavors = await asyncio.gather(*(self._flavor(n, used.get(n, set())) for n in names))
        return tuple(f for f in flavors if f is not None)

    async def _flavor(self, name: str, used: set[str]) -> FlavorItem | None:
        path = paths.spec_file(self._root, name)
        doc = await self._file(self._specs, path)
        if doc is None:
            return None
        newest = _version(doc.text, name)
        versions: dict[str, str] = {}
        for version in sorted(used - {newest} if newest else used):
            if (text := await self._older(name, path, version, doc)) is not None:
                versions[version] = text
        return FlavorItem(name, doc, versions)

    async def _older(self, name: str, path: RepoPath, version: str, doc: FileDoc) -> str | None:
        """An older version's text from the file's history; ``None`` when history lacks it."""
        key = (name, version)
        at = doc.last_change.id if doc.last_change else ""
        if key in self._versions:
            return self._versions[key]
        if self._missing.get(key) == at:
            return None
        for commit in await self._specs.history(path, limit=VERSION_HISTORY):
            with contextlib.suppress(NotFoundError):
                text = (await self._specs.read(path, ref=commit.id)).content
                if _version(text, name) == version:
                    self._versions[key] = text
                    return text
        self._missing[key] = at
        return None


def _version(text: str, name: str) -> str | None:
    """A flavor file's ``metadata.version``; ``None`` when it does not parse."""
    try:
        return parse_spec(text, expected_name=name).metadata.version
    except InvalidSpecError:
        return None
