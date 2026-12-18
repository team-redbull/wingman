"""Everything that may name a config, read for ADR-0077's rule (``domain.config_usage``).

One read of each, all through the cached reads (ADR-0011): the cluster files
on main, the flavors and the older versions their clusters are still on
(``SpecCatalog.at_version``, kept for good once found), the nodepool
defaults, the policies, and the open merge requests of the day1 and specs
projects, by the lines they add to a cluster file, a flavor, the defaults
or a policy. A text that does not parse (a cluster file, a flavor, the
defaults, a policy) is read as words, never skipped.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Final

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import FileDiff, RepoPath
from wingman_core.domain.merge_request import MergeRequest, MRState
from wingman_day1.application.approvals import RepoKey
from wingman_day1.application.clusters import ClusterFile, ClusterService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.provision_mrs import OPEN_MRS_LIMIT
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain import paths
from wingman_day1.domain.cluster_file import NodePoolValues
from wingman_day1.domain.config_usage import (
    Names,
    Source,
    added_words,
    flavor_names,
    input_names,
    mc_files_words,
    nodepool_names,
    replacement_names,
    words_of,
)
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.domain.nodepool_names import rendered_name
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.policies import Policy
from wingman_day1.ports.repos import RepoReads

MAX_DIFFS_AT_ONCE: Final = 16


@dataclass(frozen=True, slots=True)
class ClusterUse:
    """A cluster file names it: in one NodePool, or (``None``) the file as a whole."""

    ref: ClusterRef
    nodepool: str | None = None


@dataclass(frozen=True, slots=True)
class FlavorUse:
    """A flavor version names it: the latest, or one a cluster is still on."""

    name: str
    version: str | None


@dataclass(frozen=True, slots=True)
class MergeRequestUse:
    """An open merge request adds a line that names it."""

    repo: RepoKey
    merge_request: MergeRequest


@dataclass(frozen=True, slots=True)
class PolicyUse:
    """A replacement policy names it as its ``to``."""

    name: str


@dataclass(frozen=True, slots=True)
class DefaultsUse:
    """The nodepool defaults name it: every new nodepool starts with it."""


type Use = ClusterUse | FlavorUse | MergeRequestUse | PolicyUse | DefaultsUse


@dataclass(frozen=True, slots=True)
class Sources:
    """One read of every source, and what the page shows beside them."""

    sources: tuple[Source[Use], ...]
    clusters: frozenset[str]
    """Every cluster that has a file on main or in an open merge request, by both its names."""
    replacements: tuple[Policy, ...]
    """The replacement policies that parse, by name."""
    deleting: dict[str, MergeRequestUse]
    """Each file an open day1 merge request deletes, by its path."""


@dataclass(frozen=True, slots=True)
class OpenChanges:
    """What the open merge requests of both projects add, name and remove."""

    sources: list[Source[Use]]
    """A source per file a merge request changes, by the words of the lines it adds."""
    clusters: set[str]
    """The clusters whose files they add or change, by both their names."""
    deleting: dict[str, MergeRequestUse]
    """Each day1 file one deletes, by its path."""
    adding: dict[str, MergeRequestUse]
    """Each day1 file one creates, by its path: a new config's name is taken while it is open."""


class ConfigSources:
    """Read every source of ADR-0077's rule."""

    def __init__(
        self,
        *,
        day1: RepoReads,
        specs_repo: RepoReads,
        clusters: ClusterService,
        specs: SpecCatalog,
        machine_configs: MachineConfigService,
        policies: PolicyCatalog,
        naming: HostedClusterNaming,
        specs_root: str,
    ) -> None:
        """Read through the cached repos and the use cases that already read them."""
        self._repos = {RepoKey.DAY1: day1, RepoKey.SPECS: specs_repo}
        self._clusters = clusters
        self._specs = specs
        self._machine_configs = machine_configs
        self._policies = policies
        self._naming = naming
        self._specs_root = specs_root

    async def read(self, *, fresh: bool = False) -> Sources:
        """Every source; ``fresh`` reads the merge-request lists anew (a delete's second check)."""
        files, policies, defaults, opened = await asyncio.gather(
            self._clusters.clusters(),
            self._policy_sources(),
            self._defaults(),
            self.open_changes(fresh=fresh),
        )
        flavors = await self._flavors(files)
        replacements, policy_sources = policies
        found = [s for f in files for s in _cluster_sources(f)]
        found += flavors + policy_sources + defaults + opened.sources
        named = opened.clusters | {
            n for f in files for n in (f.ref.name, f.hosted_cluster.cluster_name)
        }
        return Sources(tuple(found), frozenset(named), replacements, opened.deleting)

    # ── Each kind of source ─────────────────────────────────────────────────

    async def _flavors(self, files: list[ClusterFile]) -> list[Source[Use]]:
        """Each flavor's latest version, and every older version a cluster's header names."""
        entries = await self._specs.entries()
        found: list[Source[Use]] = []
        latest: dict[str, str] = {}
        for entry in entries:
            if entry.spec is None:
                text = await self._text(
                    RepoKey.SPECS, paths.spec_file(self._specs_root, entry.name)
                )
                found.append(Source(FlavorUse(entry.name, None), Names(words=words_of(text))))
                continue
            latest[entry.name] = entry.spec.metadata.version
            names = flavor_names(entry.spec.spec.day1.values)
            found.append(Source(FlavorUse(entry.name, entry.spec.metadata.version), names))
        older = sorted(
            {
                (name, version)
                for f in files
                if (name := f.provenance.spec_name) and (version := f.provenance.spec_version)
                if name in latest and latest[name] != version
            }
        )
        versions = await asyncio.gather(*(self._specs.at_version(n, v) for n, v in older))
        found += [
            Source(FlavorUse(name, version), flavor_names(spec.spec.day1.values))
            for (name, version), spec in zip(older, versions, strict=True)
            if spec is not None
        ]
        return found

    async def _policy_sources(self) -> tuple[tuple[Policy, ...], list[Source[Use]]]:
        """Each replacement's ``to``; a policy file that does not parse, as words."""
        replacements: list[Policy] = []
        found: list[Source[Use]] = []
        for entry in await self._policies.entries():
            policy = entry.policy
            if policy is None:
                text = await self._text(RepoKey.DAY1, self._policies.path(entry.name))
                found.append(Source(PolicyUse(entry.name), Names(words=words_of(text))))
            elif policy.spec.replace is not None:
                replacements.append(policy)
                found.append(Source(PolicyUse(policy.name), replacement_names(policy.spec.replace)))
        return tuple(replacements), found

    async def _defaults(self) -> list[Source[Use]]:
        """The nodepool defaults; a file that does not parse, as words."""
        reading = await self._machine_configs.defaults()
        if not reading.found:
            return []
        if reading.error is not None:
            names = Names(
                words=words_of(await self._text(RepoKey.SPECS, paths.NODEPOOL_DEFAULTS_FILE))
            )
        else:
            names = input_names([entry.to_input() for entry in reading.defaults.configs])
        return [Source(DefaultsUse(), names)]

    async def open_changes(self, *, fresh: bool = False) -> OpenChanges:
        """What the open merge requests change; ``fresh`` reads their lists anew."""
        if fresh:
            for reads in self._repos.values():
                reads.forget_merge_requests()
        limit = asyncio.Semaphore(MAX_DIFFS_AT_ONCE)
        opened = await asyncio.gather(
            *(
                reads.merge_requests(state=MRState.OPENED, limit=OPEN_MRS_LIMIT)
                for reads in self._repos.values()
            )
        )

        async def diff(repo: RepoKey, mr: MergeRequest) -> tuple[MergeRequestUse, list[FileDiff]]:
            async with limit:
                return MergeRequestUse(repo, mr), await self._repos[repo].merge_request_diff(mr)

        diffs = await asyncio.gather(
            *(diff(repo, mr) for repo, mrs in zip(self._repos, opened, strict=True) for mr in mrs)
        )
        found = OpenChanges([], set(), {}, {})
        for use, changes in diffs:
            for change in changes:
                if use.repo is RepoKey.DAY1 and change.new_file:
                    found.adding.setdefault(str(change.new_path), use)
                if change.deleted_file:
                    if use.repo is RepoKey.DAY1:
                        found.deleting.setdefault(str(change.old_path), use)
                    continue
                if not self._is_source(use.repo, change.new_path):
                    continue
                cluster = self._cluster_of(change.new_path)
                if cluster is not None:
                    found.clusters.update(cluster)
                names = Names(words=added_words(change.diff))
                found.sources.append(Source(use, names, cluster=cluster[0] if cluster else None))
        return found

    def _is_source(self, repo: RepoKey, path: RepoPath) -> bool:
        """A cluster file or a policy (day1), a flavor or the nodepool defaults (specs)."""
        if repo is RepoKey.SPECS:
            flavor = path.parts[:-1] == RepoPath(self._specs_root).parts and path.name.endswith(
                paths.SPEC_SUFFIX
            )
            return flavor or path == paths.NODEPOOL_DEFAULTS_FILE
        return paths.policy_of(path) is not None or self._cluster_of(path) is not None

    def _cluster_of(self, path: RepoPath) -> tuple[str, str] | None:
        """A cluster file's ``clusterName`` (the chart's, from its stem) and stem; else ``None``."""
        entry = paths.parse_hosted_clusters_path(path)
        if entry is None:
            return None
        stem = entry.filename.removesuffix(paths.CLUSTER_SUFFIX)
        return self._naming.for_file(stem).cluster_name, stem

    async def _text(self, repo: RepoKey, path: RepoPath) -> str:
        """A file's text on main; empty when it is gone since it was listed."""
        try:
            return (await self._repos[repo].read(path)).content
        except NotFoundError:
            return ""


def _cluster_sources(file: ClusterFile) -> list[Source[Use]]:
    """A cluster file's NodePools, its ``mcFiles``; a file that does not parse, as words."""
    cluster = file.hosted_cluster.cluster_name
    if file.values is None:
        return [Source(ClusterUse(file.ref), Names(words=words_of(file.content)), cluster=cluster)]
    found: list[Source[Use]] = [
        Source(
            ClusterUse(file.ref, _pool_name(pool, index, cluster)), nodepool_names(pool), cluster
        )
        for index, pool in enumerate(file.values.nodepools)
    ]
    listed = mc_files_words(file.content)
    if listed:
        found.append(Source(ClusterUse(file.ref), Names(configs=listed), cluster=cluster))
    return found


def _pool_name(pool: NodePoolValues, index: int, cluster: str) -> str:
    """The NodePool the chart renders for a file entry, else its position."""
    entry = {"name": pool.name, "infraEnvName": pool.infra_env_name}
    return rendered_name(entry, cluster_name=cluster) or f"nodepool[{index}]"
