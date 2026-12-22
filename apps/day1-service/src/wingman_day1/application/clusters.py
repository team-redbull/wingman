"""Hosted clusters: list, show, preview, create, modify, delete.

Reads come from the day1 repo's default branch; a file that does not parse
is shown with its error. A modify or delete goes through the
``ClusterProvisioner``, a merge request (ADR-0017). A preview or a create is
``cluster_create``'s: the new file, its checks, and the platform's
provision-cluster workflow (ADR-0042).
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import Commit, FileContent
from wingman_core.domain.users import User
from wingman_day1.application.cluster_create import ClusterCreation, CreateCluster, RenderedCluster
from wingman_day1.application.cluster_flavor import logical_nodepool_problems
from wingman_day1.application.flavor_locks import FlavorLocks
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.parsed_files import ParsedFiles
from wingman_day1.application.placement import PlacementService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.application.tree import Day1Tree, read_tree
from wingman_day1.domain.changes import ClusterAction, ClusterChange, ProvisionResult
from wingman_day1.domain.cluster_delete import delete_confirm_problems, delete_summary
from wingman_day1.domain.cluster_file import (
    NO_WORKFLOW_KEYS,
    ClusterValues,
    WorkflowKeys,
    edit_problems,
    require_valid,
)
from wingman_day1.domain.cluster_header import Provenance
from wingman_day1.domain.errors import (
    AmbiguousNameError,
    InvalidInputError,
    ResourceNotFoundError,
    StaleError,
)
from wingman_day1.domain.kind_names import describe_cluster_file
from wingman_day1.domain.names import (
    ClusterNaming,
    HostedClusterNaming,
    HostedClusterRef,
    NameSuggestion,
)
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.policies import Measure
from wingman_day1.domain.policy_effects import nodes_in
from wingman_day1.domain.tuning_profiles import edit_text_problems
from wingman_day1.domain.workflows import ProvisionRun
from wingman_day1.ports.changes import ClusterProvisioner
from wingman_day1.ports.repos import RepoReads
from wingman_day1.ports.workflows import ProvisionWorkflow

MAX_LIST_CONCURRENCY = 16


@dataclass(frozen=True, slots=True)
class ClusterFile:
    """A cluster file at the default branch, read and interpreted."""

    ref: ClusterRef
    content: str
    last_commit_id: str
    naming: ClusterNaming
    hosted_cluster: HostedClusterRef
    provenance: Provenance
    values: ClusterValues | None
    """``None`` when the file does not parse; ``problems`` says why."""
    problems: tuple[str, ...] = ()
    last_change: Commit | None = None


class ClusterService:
    """The cluster use cases."""

    def __init__(
        self,
        day1: RepoReads,
        sites: SiteCatalog,
        specs: SpecCatalog,
        provisioner: ClusterProvisioner,
        machine_configs: MachineConfigService,
        *,
        naming: HostedClusterNaming,
        provision: ProvisionWorkflow,
        placement: PlacementService | None = None,
        owned: WorkflowKeys = NO_WORKFLOW_KEYS,
        policies: PolicyCatalog | None = None,
    ) -> None:
        """Read through ``day1`` (cached); write through ``provision`` and ``provisioner``.

        A create starts the provision-cluster workflow (ADR-0042); a modify or
        delete opens a merge request through ``provisioner``.
        With ``placement``, a new cluster's MCE must pass the placement rule
        (ADR-0050). With ``owned``, a modify may not change the keys a
        workflow owns: versions (ADR-0055), NodePool replicas (ADR-0062).
        A modify keeps the locks of the cluster's flavor (ADR-0075), read
        through ``specs`` and ``machine_configs``. With ``policies``, a create
        or modify may not grow a cluster over a ``cluster-nodes`` limit (ADR-0076).
        """
        self._day1 = day1
        self._provisioner = provisioner
        self._machine_configs = machine_configs
        self._naming = naming
        self._parsed = ParsedFiles()
        self._owned = owned
        self._locks = FlavorLocks(specs, machine_configs, naming)
        self._specs = specs
        self._policies = policies
        self._create = ClusterCreation(
            day1,
            sites,
            specs,
            machine_configs,
            naming=naming,
            provision=provision,
            placement=placement,
            owned=owned,
            policies=policies,
        )

    # ── Reads ───────────────────────────────────────────────────────────────

    async def clusters(self) -> list[ClusterFile]:
        """Every cluster file under every MCE, including off-convention and unparsable ones."""
        tree = await read_tree(self._day1)
        limit = asyncio.Semaphore(MAX_LIST_CONCURRENCY)

        async def one(ref: ClusterRef) -> ClusterFile | None:
            async with limit:
                try:
                    return await self._load(ref, with_commit=True)
                except ResourceNotFoundError:
                    return None  # removed between the tree listing and the read

        loaded = await asyncio.gather(*(one(ref) for ref in tree.clusters))
        return [c for c in loaded if c is not None]

    async def tree(self) -> Day1Tree:
        """Where every cluster file is: one listing of the day1 repo, for many ``locate``."""
        return await read_tree(self._day1)

    async def locate(
        self,
        name: str,
        *,
        site: str | None = None,
        mce: str | None = None,
        tree: Day1Tree | None = None,
    ) -> ClusterRef:
        """Where a cluster is. With ``site`` and ``mce`` it is taken as given.

        Found in ``tree``, a listing the caller already read, else in a new one.
        """
        if site and mce:
            return ClusterRef(site, mce, name)
        listing = tree if tree is not None else await read_tree(self._day1)
        matches = [
            ref
            for ref in listing.find(name)
            if (site is None or ref.site == site) and (mce is None or ref.mce == mce)
        ]
        if not matches:
            raise ResourceNotFoundError(f"cluster {name!r} does not exist in the day1 repo")
        if len(matches) > 1:
            where = ", ".join(f"{r.site}/{r.mce}" for r in matches)
            raise AmbiguousNameError(f"cluster {name!r} exists under {where}; pass site and mce")
        return matches[0]

    async def get(self, ref: ClusterRef) -> ClusterFile:
        """One cluster file, with its last change."""
        return await self._load(ref, with_commit=True)

    async def hosted_cluster(self, ref: ClusterRef) -> HostedClusterRef:
        """The HostedCluster the file renders: its ``clusterName`` key, else the stem (ADR-0015).

        Reads the file only, not its history. A missing file is ``NotFoundError``.
        """
        return (await self._load(ref, with_commit=False)).hosted_cluster

    async def read(self, ref: ClusterRef) -> ClusterFile:
        """One cluster file without its last change: its text, values and header."""
        return await self._load(ref, with_commit=False)

    async def values(self, ref: ClusterRef) -> ClusterValues | None:
        """The file's values; ``None`` when it does not parse. Reads the file only, not its history.

        A missing file is ``NotFoundError``.
        """
        return (await self._load(ref, with_commit=False)).values

    async def history(self, ref: ClusterRef) -> list[Commit]:
        """Commits that changed the cluster's file, newest first."""
        return await self._day1.history(ref.path)

    async def changed_since(self, ref: ClusterRef, commit_id: str) -> bool:
        """Whether the cluster's file changed after ``commit_id``, a commit it was read at.

        A read's ``last_commit_id`` is the commit the repo was read at (ADR-0035):
        another id now means the repo moved, not that this file did.
        """
        current = await self._read(ref)
        return commit_id != current.last_commit_id and await self._day1.changed_since(
            ref.path, commit_id
        )

    async def web_url(self, ref: ClusterRef) -> str:
        """The file in GitLab's UI, at the default branch."""
        project = await self._day1.project()
        return f"{project.web_url}/-/blob/{project.default_branch}/{ref.path}"

    # ── Create (``cluster_create``) ─────────────────────────────────────────

    async def suggest_name(self, *, site: str, mce: str, flavor: str) -> NameSuggestion:
        """A free name for a new cluster from ``flavor`` under ``site``/``mce`` (ADR-0040)."""
        return await self._create.suggest_name(site=site, mce=mce, flavor=flavor)

    async def preview(self, request: CreateCluster) -> RenderedCluster:
        """Render and check a new cluster file without writing anything."""
        return await self._create.preview(request)

    async def create(self, request: CreateCluster, *, user: User) -> ProvisionRun:
        """Start the provision-cluster workflow for a new cluster (ADR-0042)."""
        return await self._create.create(request, user=user)

    async def provision_run(self, name: str) -> ProvisionRun:
        """The provision run of the cluster file ``<name>.yaml``; 404 when there is none."""
        return await self._create.provision_run(name)

    # ── Modify and delete ───────────────────────────────────────────────────

    async def modify(
        self,
        ref: ClusterRef,
        content: str,
        *,
        user: User,
        summary: str,
        last_commit_id: str | None = None,
        title_extra: str | None = None,
    ) -> ProvisionResult:
        """Propose a new content for an existing file, guarded by the revision it was read at.

        Refused when it breaks a rule of the file (``edit_problems``) or of its
        tuning profiles, or a lock of the cluster's flavor (``FlavorLocks``, ADR-0075),
        or grows it over a limit policy (ADR-0076).
        """
        current = await self._read(ref)
        expected = await self._expect(ref, current, last_commit_id)
        if content == current.content:
            raise InvalidInputError("the edit changes nothing", ["the content is identical"])
        name = (await self.hosted_cluster(ref)).cluster_name  # its NodePools, tuning/<it>/
        problems = edit_problems(
            current.content, content, owned=self._owned, cluster_name=name, kind=ref.kind
        )
        if not problems:
            problems = await logical_nodepool_problems(
                self._specs, current.content, content, cluster_name=name
            )
        if not problems:
            tuning = await self._machine_configs.tuning()
            problems = edit_text_problems(current.content, content, tuning, cluster_name=name)
            problems += await self._locks.problems(ref.name, current.content, content)
        require_valid(problems, message="the edit is not valid")
        await self.require_nodes(
            f"cluster {ref.name}", before=nodes_in(current.content), after=nodes_in(content)
        )
        return await self._provisioner.apply(
            ClusterChange(
                action=ClusterAction.MODIFY,
                cluster=ref,
                requested_by=user,
                summary=summary or f"Modify cluster {ref.name} via Wingman",
                content=content,
                last_commit_id=expected,
                title_extra=title_extra,
            )
        )

    async def delete(
        self, ref: ClusterRef, *, user: User, last_commit_id: str | None = None, confirm: str = ""
    ) -> ProvisionResult:
        """Propose removing the file (its Application goes); a KV cluster's needs ``confirm``."""
        if problems := delete_confirm_problems(ref, confirm):
            raise InvalidInputError("the delete is not confirmed", problems)
        current = await self._read(ref)
        expected = await self._expect(ref, current, last_commit_id)
        return await self._provisioner.apply(
            ClusterChange(
                action=ClusterAction.DELETE,
                cluster=ref,
                requested_by=user,
                summary=delete_summary(ref),
                last_commit_id=expected,
            )
        )

    async def require_nodes(self, subject: str, *, before: int | None, after: int) -> None:
        """Refuse growing a cluster over a ``cluster-nodes`` limit, naming it (ADR-0076).

        ``before`` is ``None`` for a new cluster. What is already over is
        kept: it may shrink, or take a change that does not grow it.
        """
        if self._policies is not None:
            await self._policies.require_within(
                Measure.CLUSTER_NODES, before=before, after=after, subject=subject
            )

    # ── Internals ───────────────────────────────────────────────────────────

    async def _read(self, ref: ClusterRef) -> FileContent:
        try:
            return await self._day1.read(ref.path)
        except NotFoundError as exc:
            raise ResourceNotFoundError(
                f"cluster {ref.name!r} does not exist under {ref.site}/{ref.mce}"
            ) from exc

    async def _expect(self, ref: ClusterRef, current: FileContent, expected: str | None) -> str:
        if (
            expected is not None
            and expected != current.last_commit_id
            and await self._day1.changed_since(ref.path, expected)
        ):
            raise StaleError(
                f"cluster {ref.name!r} changed since it was read ({expected[:8]} → "
                f"{current.last_commit_id[:8]}); reload and try again"
            )
        return expected or current.last_commit_id

    async def _load(self, ref: ClusterRef, *, with_commit: bool) -> ClusterFile:
        file = await self._read(ref)
        parsed = self._parsed.parse(file.content)
        last_change = await self._day1.last_change(ref.path) if with_commit else None
        values = parsed.values
        explicit = values.cluster_name if values else None
        return ClusterFile(
            ref=ref,
            content=file.content,
            last_commit_id=file.last_commit_id,
            naming=describe_cluster_file(ref, prefix=self._naming.site_prefix),
            hosted_cluster=self._naming.for_file(ref.name, explicit=explicit),
            provenance=parsed.provenance,
            values=values,
            problems=parsed.problems,
            last_change=last_change,
        )
