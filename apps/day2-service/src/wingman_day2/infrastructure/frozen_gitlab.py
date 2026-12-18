"""FrozenGitLab: day2's writes, refused while a change freeze covers them (ADR-0079).

Every day2 write is a commit to a team repo (a new add-on MR, a fleet or pin
change, an edit of a pending MR) or a merge from Approvals, and every one of
them goes through the GitLab port day2's use cases are given: this wrapper
is that port. Before a commit it asks day1 for the freezes and judges the
commit's paths (``sites/<site>/mces/<mce>/...`` is that MCE, the team's
catalog and fleet defaults are the platform); before a merge, the merge
request's. Day1 not answering refuses the write (``Day1UnavailableError``,
502): the freezes are then unknown, never none. Reads pass through.
"""

from __future__ import annotations

from collections.abc import Sequence

from wingman_core.domain.freezes import require_open, targets_of
from wingman_core.domain.git import (
    AccessLevel,
    Branch,
    Commit,
    CommitAuthor,
    FileChange,
    FileContent,
    FileDiff,
    Project,
    RepoArchive,
    RepoPath,
    TreeEntry,
)
from wingman_core.domain.merge_request import (
    MergeRequest,
    MergeRequestRef,
    MRState,
    NewMergeRequest,
)
from wingman_core.ports.clock import Clock
from wingman_core.ports.gitlab import GitLabPort
from wingman_day2.ports import Day1Freezes


class FrozenGitLab:
    """A GitLabPort whose commits, approvals and merges first ask the freezes."""

    def __init__(self, inner: GitLabPort, freezes: Day1Freezes, clock: Clock) -> None:
        """Write through ``inner`` once ``freezes`` (day1) has nothing against it at ``clock()``."""
        self._inner = inner
        self._freezes = freezes
        self._clock = clock

    async def _require_open(self, paths: Sequence[RepoPath]) -> None:
        targets = targets_of(paths)
        if targets:
            require_open(await self._freezes.freezes(), targets, self._clock())

    # ── The writes a freeze refuses ─────────────────────────────────────────

    async def commit(
        self,
        project_id: int,
        *,
        branch: str,
        message: str,
        changes: Sequence[FileChange],
        start_branch: str | None = None,
        author: CommitAuthor | None = None,
    ) -> Commit:
        """See GitLabPort.commit; refused while a freeze covers a path it changes."""
        paths = [p for c in changes for p in (c.path, c.previous_path) if p is not None]
        await self._require_open(paths)
        return await self._inner.commit(
            project_id,
            branch=branch,
            message=message,
            changes=changes,
            start_branch=start_branch,
            author=author,
        )

    async def approve_merge_request(self, ref: MergeRequestRef) -> None:
        """See GitLabPort.approve_merge_request; refused as its merge would be, so none is left."""
        await self._require_mr_open(ref)
        await self._inner.approve_merge_request(ref)

    async def merge_merge_request(
        self, ref: MergeRequestRef, *, sha: str | None = None
    ) -> MergeRequest:
        """See GitLabPort.merge_merge_request; refused while a freeze covers what it changes."""
        await self._require_mr_open(ref)
        return await self._inner.merge_merge_request(ref, sha=sha)

    async def _require_mr_open(self, ref: MergeRequestRef) -> None:
        diffs = await self._inner.merge_request_diff(ref)
        await self._require_open([p for d in diffs for p in (d.old_path, d.new_path)])

    # ── Everything else passes through ───────────────────────────────────────

    async def get_project(self, project: int | str) -> Project:
        """See GitLabPort.get_project."""
        return await self._inner.get_project(project)

    async def list_group_projects(self, group: str) -> list[Project]:
        """See GitLabPort.list_group_projects."""
        return await self._inner.list_group_projects(group)

    async def access_level(self, project_id: int) -> AccessLevel:
        """See GitLabPort.access_level."""
        return await self._inner.access_level(project_id)

    async def read_file(self, project_id: int, path: RepoPath, ref: str) -> FileContent:
        """See GitLabPort.read_file."""
        return await self._inner.read_file(project_id, path, ref)

    async def list_tree(
        self, project_id: int, path: RepoPath, ref: str, *, recursive: bool = False
    ) -> list[TreeEntry]:
        """See GitLabPort.list_tree."""
        return await self._inner.list_tree(project_id, path, ref, recursive=recursive)

    async def list_branches(self, project_id: int) -> list[Branch]:
        """See GitLabPort.list_branches."""
        return await self._inner.list_branches(project_id)

    async def get_branch(self, project_id: int, name: str) -> Branch:
        """See GitLabPort.get_branch."""
        return await self._inner.get_branch(project_id, name)

    async def read_archive(self, project_id: int, sha: str, *, max_bytes: int) -> RepoArchive:
        """See GitLabPort.read_archive."""
        return await self._inner.read_archive(project_id, sha, max_bytes=max_bytes)

    async def create_branch(self, project_id: int, name: str, ref: str) -> Branch:
        """See GitLabPort.create_branch (no content: only a commit on it changes a file)."""
        return await self._inner.create_branch(project_id, name, ref)

    async def list_commits(
        self, project_id: int, *, ref: str, path: RepoPath | None = None, limit: int = 50
    ) -> list[Commit]:
        """See GitLabPort.list_commits."""
        return await self._inner.list_commits(project_id, ref=ref, path=path, limit=limit)

    async def get_commit(self, project_id: int, sha: str) -> Commit:
        """See GitLabPort.get_commit."""
        return await self._inner.get_commit(project_id, sha)

    async def commit_diff(self, project_id: int, sha: str) -> list[FileDiff]:
        """See GitLabPort.commit_diff."""
        return await self._inner.commit_diff(project_id, sha)

    async def create_merge_request(self, project_id: int, request: NewMergeRequest) -> MergeRequest:
        """See GitLabPort.create_merge_request (its branch's commit was asked already)."""
        return await self._inner.create_merge_request(project_id, request)

    async def get_merge_request(self, ref: MergeRequestRef) -> MergeRequest:
        """See GitLabPort.get_merge_request."""
        return await self._inner.get_merge_request(ref)

    async def list_merge_requests(
        self,
        project_id: int,
        *,
        state: MRState | None = MRState.OPENED,
        labels: Sequence[str] = (),
        limit: int = 100,
    ) -> list[MergeRequest]:
        """See GitLabPort.list_merge_requests."""
        return await self._inner.list_merge_requests(
            project_id, state=state, labels=labels, limit=limit
        )

    async def merge_request_diff(self, ref: MergeRequestRef) -> list[FileDiff]:
        """See GitLabPort.merge_request_diff."""
        return await self._inner.merge_request_diff(ref)

    async def close_merge_request(self, ref: MergeRequestRef) -> MergeRequest:
        """See GitLabPort.close_merge_request: rejecting a change is never frozen."""
        return await self._inner.close_merge_request(ref)

    async def comment_on_merge_request(self, ref: MergeRequestRef, body: str) -> None:
        """See GitLabPort.comment_on_merge_request."""
        await self._inner.comment_on_merge_request(ref, body)
