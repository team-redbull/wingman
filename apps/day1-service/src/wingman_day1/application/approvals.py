"""Approvals for the day1 and specs projects, on ``wingman_core``'s ``Approvals``.

A merge request is addressed by ``(repo, iid)`` where ``repo`` maps to exactly
one project (ADR-0007). Approving merges the commit the approver reviewed
(``sha``); if CI or a person pushed since, the merge is refused rather
than merging what nobody saw (ADR-0006).

Editing an MR's files adds a commit on top of its branch, never a force-push,
guarded per file by the revision the reviewer saw. A cluster file edited this
way must keep every automation-owned key as the branch has it, and, with
``DAY1_UPGRADES`` on, its versions too (ADR-0055). An edit of a flavor
cluster's file keeps its flavor's locks (``FlavorLocks``, ADR-0075). An edit
of a policy file must still be a valid policy (ADR-0076), and one of a new
machine config keeps its Butane's rules, ``{OPENSHIFT_VERSION}`` first (ADR-0077).

The list also shows the provision-cluster workflow's open day1 MRs, marked
as the workflow's; they are reviewed and merged in GitLab, never here: the
workflow records no requester, so "nobody approves their own change" could
not hold, and ``Approvals`` refuses an MR without the ``wingman`` label
(ADR-0042's amendment).
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum

from wingman_core.application.approvals import Approvals, PendingChange, describe
from wingman_core.domain.cluster_kinds import HostedClusterKind
from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import FileChange, FileDiff, RepoPath, commit_author
from wingman_core.domain.merge_request import MergeRequest, MergeRequestRef, MRState
from wingman_core.domain.mr_conventions import WINGMAN_LABEL
from wingman_core.domain.users import User
from wingman_core.ports.gitlab import GitLabPort
from wingman_day1.application.cluster_flavor import logical_nodepool_problems
from wingman_day1.application.flavor_locks import FlavorLocks
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.provision_mrs import provision_merge_requests
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain import paths
from wingman_day1.domain.cluster_file import NO_WORKFLOW_KEYS, WorkflowKeys, edit_problems
from wingman_day1.domain.errors import (
    InvalidInputError,
    InvalidPolicyError,
    InvalidSpecError,
    StaleError,
)
from wingman_day1.domain.new_machine_config import butane_problems, is_new_config_path
from wingman_day1.domain.policies import Measure, parse_policy
from wingman_day1.domain.policy_effects import nodes_in
from wingman_day1.domain.specs import parse_spec
from wingman_day1.domain.workflows import (
    PROVISION_WORKFLOW,
    WorkflowName,
    provision_branch_stem,
)
from wingman_day1.ports.freezes import WriteGate
from wingman_day1.ports.repos import RepoReads


class RepoKey(StrEnum):
    """The repositories day1 manages; each is one project."""

    DAY1 = "day1"
    SPECS = "specs"


@dataclass(frozen=True, slots=True)
class Change:
    """A merge request in a managed repository."""

    repo: RepoKey
    pending: PendingChange

    @property
    def opened_by_workflow(self) -> WorkflowName | None:
        """``provision-cluster`` for that workflow's day1 MR; ``None`` for Wingman's own."""
        branch = self.pending.merge_request.source_branch
        if self.repo is RepoKey.DAY1 and provision_branch_stem(branch) is not None:
            return PROVISION_WORKFLOW
        return None


class ApprovalService:
    """List, show, edit, approve and reject Wingman MRs in the day1 and specs projects."""

    def __init__(
        self,
        gitlab: GitLabPort,
        repos: Mapping[RepoKey, RepoReads],
        *,
        locks: FlavorLocks,
        owned: WorkflowKeys = NO_WORKFLOW_KEYS,
        specs: SpecCatalog | None = None,
        policies: PolicyCatalog | None = None,
        freezes: WriteGate | None = None,
    ) -> None:
        """Act through ``gitlab``; ``repos`` give each project and its cached MR lists.

        ``locks``: a review edit of a flavor cluster's file may not break its
        flavor (ADR-0075). ``owned``: the keys a workflow owns, which a review
        edit of a cluster already on the target branch may not change: its
        versions (``DAY1_UPGRADES``, ADR-0055), its NodePools' replicas as the
        target branch has them (``DAY1_SCALE_NODEPOOLS``, ADR-0062). With ``specs``,
        a review edit of a flavor cluster adds no NodePool of a logical
        nodepool its flavor lacks (ADR-0075). With ``policies``, it may not grow
        the cluster over a ``cluster-nodes`` limit, nor further over one (ADR-0076).
        With ``freezes``, merging or editing an MR an active change freeze
        covers is refused, by the files it changes (ADR-0079).
        """
        self._gitlab = gitlab
        self._approvals = Approvals(gitlab)
        self._repos = dict(repos)
        self._locks = locks
        self._owned = owned
        self._specs = specs
        self._policies = policies
        self._freezes = freezes

    async def pending(self) -> list[Change]:
        """Open Wingman MRs in both projects, newest first, whatever branch they target.

        The provision-cluster workflow's open day1 MRs are listed too, to be
        seen (``Change.opened_by_workflow``); approving one here is refused.
        """
        lists, provisions = await asyncio.gather(
            asyncio.gather(
                *(
                    reads.merge_requests(state=MRState.OPENED, labels=(WINGMAN_LABEL,))
                    for reads in self._repos.values()
                )
            ),
            self._provision_merge_requests(),
        )
        changes = [
            Change(repo, describe(mr))
            for repo, mrs in zip(self._repos, lists, strict=True)
            for mr in mrs
        ]
        listed = {c.pending.merge_request.ref for c in changes}
        changes += [Change(RepoKey.DAY1, describe(mr)) for mr in provisions if mr.ref not in listed]
        return sorted(
            changes,
            key=lambda c: (c.pending.merge_request.created_at, c.pending.merge_request.ref),
            reverse=True,
        )

    async def get(self, repo: RepoKey, iid: int) -> tuple[Change, list[FileDiff]]:
        """One MR and what it changes; ``sha`` is the branch head, read before the diff.

        See ``Approvals.get``: approving that ``sha`` can only merge what the
        reviewer saw, or less, never more.
        """
        ref = await self._ref(repo, iid)
        change = await self._approvals.get(ref, managed=await self._managed())
        diffs = await self._gitlab.merge_request_diff(ref)
        return Change(repo, change), diffs

    async def approve(self, repo: RepoKey, iid: int, *, sha: str, approver: User) -> Change:
        """Approve and merge the reviewed commit; the approver may not be the requester."""
        ref = await self._ref(repo, iid)
        if self._freezes is not None:
            diffs = await self._gitlab.merge_request_diff(ref)
            paths = [p for d in diffs for p in (d.old_path, d.new_path)]
            await self._freezes.require_open(paths)
        merged = await self._approvals.approve(
            ref, approver=approver, reviewed_sha=sha, managed=await self._managed()
        )
        reads = self._repos[repo]
        reads.forget_files()
        reads.forget_merge_requests()
        return Change(repo, describe(merged))

    async def reject(self, repo: RepoKey, iid: int) -> Change:
        """Close without merging."""
        ref = await self._ref(repo, iid)
        closed = await self._approvals.reject(ref, managed=await self._managed())
        self._repos[repo].forget_merge_requests()
        return Change(repo, describe(closed))

    async def update(
        self,
        repo: RepoKey,
        iid: int,
        files: Mapping[str, str],
        *,
        user: User,
        sha: str | None = None,
        message: str = "",
    ) -> tuple[Change, list[FileDiff]]:
        """Commit edited files onto the MR's branch, on top of whatever is there."""
        ref = await self._ref(repo, iid)
        change = await self._approvals.get(ref, managed=await self._managed())
        merge_request = change.merge_request
        if merge_request.state is not MRState.OPENED:
            raise StaleError(f"{ref} is {merge_request.state}; only an open MR can be edited")
        if sha is not None and sha != merge_request.sha:
            raise StaleError(
                f"{ref} moved since it was reviewed ({sha[:8]} → {merge_request.sha[:8]}); "
                "reload it before editing"
            )
        reviewed = sha or merge_request.sha
        diffs = await self._gitlab.merge_request_diff(ref)
        editable = {str(d.new_path) for d in diffs if not d.deleted_file}
        outside = sorted(set(files) - editable)
        if outside:
            raise InvalidInputError(
                "only files this merge request changes can be edited here", outside
            )
        if not files:
            raise InvalidInputError("nothing to commit", ["no files were sent"])
        if self._freezes is not None:
            await self._freezes.require_open([RepoPath(path) for path in files])
        changes = [
            await self._guarded_update(
                repo,
                ref,
                RepoPath(path),
                content,
                at=reviewed,
                target=merge_request.target_branch,
            )
            for path, content in sorted(files.items())
        ]
        await self._gitlab.commit(
            ref.project_id,
            branch=merge_request.source_branch,
            message=(message or f"Edit {len(changes)} file(s) of !{iid} in Wingman review")
            + f"\n\nRequested-by: {user.username}",
            changes=changes,
            author=commit_author(user),
        )
        self._repos[repo].forget_merge_requests()
        return await self.get(repo, iid)

    # ── Internals ───────────────────────────────────────────────────────────

    async def _provision_merge_requests(self) -> list[MergeRequest]:
        day1 = self._repos.get(RepoKey.DAY1)
        if day1 is None:
            return []
        return [p.merge_request for p in await provision_merge_requests(day1)]

    async def _on_target(self, ref: MergeRequestRef, path: RepoPath, branch: str) -> str | None:
        """``path`` on ``branch``; ``None`` when it is not there (a file the MR adds)."""
        try:
            return (await self._gitlab.read_file(ref.project_id, path, branch)).content
        except NotFoundError:
            return None

    async def _ref(self, repo: RepoKey, iid: int) -> MergeRequestRef:
        return MergeRequestRef((await self._repos[repo].project()).id, iid)

    async def _managed(self) -> set[int]:
        projects = await asyncio.gather(*(reads.project() for reads in self._repos.values()))
        return {p.id for p in projects}

    async def _guarded_update(
        self,
        repo: RepoKey,
        ref: MergeRequestRef,
        path: RepoPath,
        content: str,
        *,
        at: str,
        target: str,
    ) -> FileChange:
        try:
            current = await self._gitlab.read_file(ref.project_id, path, at)
        except NotFoundError:
            return FileChange.create(path, content)
        entry = paths.parse_hosted_clusters_path(path) if repo is RepoKey.DAY1 else None
        if entry is not None:
            main = (
                await self._on_target(ref, path, target)
                if self._owned != NO_WORKFLOW_KEYS
                else None
            )
            kind = entry.cluster.kind if entry.cluster else HostedClusterKind.TENANT
            problems = edit_problems(
                current.content, content, owned=self._owned, main=main, kind=kind
            )
            if not problems and entry.cluster is not None:
                problems = await self._locks.problems(entry.cluster.name, current.content, content)
            if not problems and self._specs is not None:
                problems = await logical_nodepool_problems(self._specs, current.content, content)
            if problems:
                raise InvalidInputError(f"the edit of {path} is not valid", problems)
            if self._policies is not None and entry.cluster is not None:
                await self._policies.require_within(
                    Measure.CLUSTER_NODES,
                    before=nodes_in(current.content),
                    after=nodes_in(content),
                    subject=f"cluster {entry.cluster.name}",
                )
        if repo is RepoKey.SPECS and str(path).endswith(paths.SPEC_SUFFIX):
            try:
                parse_spec(content, expected_name=path.name.removesuffix(paths.SPEC_SUFFIX))
            except InvalidSpecError as exc:
                raise InvalidInputError(f"the edit of {path} is not valid", exc.problems) from exc
        policy = paths.policy_of(path) if repo is RepoKey.DAY1 else None
        if policy is not None:
            try:
                parse_policy(content, expected_name=policy)
            except InvalidPolicyError as exc:
                raise InvalidInputError(f"the edit of {path} is not valid", exc.problems) from exc
        if (
            repo is RepoKey.DAY1
            and is_new_config_path(path)
            and (problems := butane_problems(content))
        ):
            raise InvalidInputError(f"the edit of {path} is not valid", problems)
        return FileChange.update(path, content, last_commit_id=current.last_commit_id)
