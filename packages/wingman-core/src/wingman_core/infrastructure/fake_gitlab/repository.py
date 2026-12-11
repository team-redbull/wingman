"""A fake project's repository: its files, branches, commits and merge requests.

What InMemoryGitLab keeps of each project, and what GitLab does with it:
reading files and trees, committing with GitLab's failures, opening,
merging and closing merge requests, and what Git decides along the way
(which commit a ref names, a commit's ancestors, the merge base, a
three-way merge, whether ``git log -- <path>`` lists a commit). Accounts,
access and the port's answers are InMemoryGitLab's.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from wingman_core.domain.errors import (
    AlreadyExistsError,
    InvalidRequestError,
    NotFoundError,
    NotMergeableError,
    RevisionConflictError,
)
from wingman_core.domain.git import (
    CommitAuthor,
    EntryKind,
    FileChange,
    FileContent,
    FileDiff,
    Project,
    RepoArchive,
    RepoPath,
    TreeEntry,
)
from wingman_core.domain.merge_request import MRState, NewMergeRequest
from wingman_core.infrastructure.fake_gitlab.trees import apply_change, changed_within, diff_trees
from wingman_core.ports.clock import Clock

Visibility = Literal["private", "internal", "public"]
"""A project's visibility, as GitLab names it."""


@dataclass(frozen=True, slots=True)
class CommitRecord:
    """One commit, with the whole file tree and each file's last change."""

    id: str
    parents: tuple[str, ...]
    files: Mapping[str, str]
    file_commits: Mapping[str, str]
    title: str
    message: str
    authored_at: datetime
    sequence: int
    author: CommitAuthor | None = None


@dataclass(slots=True)
class MergeRequestRecord:
    """One merge request, as the fake keeps it."""

    iid: int
    request: NewMergeRequest
    state: MRState
    created_at: datetime
    updated_at: datetime
    merged_at: datetime | None = None
    approvals: set[str] = field(default_factory=set)
    final_diff: list[FileDiff] | None = None
    """Frozen when the MR stops being open; its source branch may be deleted."""
    notes: list[str] = field(default_factory=list)
    """Comments, oldest first."""


@dataclass(slots=True)
class ProjectRecord:
    """One project: its branches, commits and merge requests, and Git's rules over them."""

    project: Project
    clock: Clock
    """The GitLab's clock: when a commit is made, a merge request opened, merged or closed."""
    sequence: Iterator[int]
    """The GitLab's commit counter, shared by its projects: a commit's id and its order."""
    visibility: Visibility = "private"
    branches: dict[str, str] = field(default_factory=dict)
    commits: dict[str, CommitRecord] = field(default_factory=dict)
    merge_requests: dict[int, MergeRequestRecord] = field(default_factory=dict)
    next_iid: int = 1

    # ── Files and trees ─────────────────────────────────────────────────────

    def read(self, path: RepoPath, ref: str) -> FileContent:
        """A file at ``ref``, with the commit that last changed it as of ``ref``."""
        commit = self.resolve(ref)
        key = str(path)
        if key not in commit.files:
            raise NotFoundError(f"file {key} not found at {ref}")
        return FileContent(
            path=path, ref=ref, content=commit.files[key], last_commit_id=commit.file_commits[key]
        )

    def tree(self, path: RepoPath, ref: str, *, recursive: bool) -> list[TreeEntry]:
        """The entries under ``path`` at ``ref``, sorted; a missing directory is not found."""
        commit = self.resolve(ref)
        prefix = "" if path.is_root else f"{path}/"
        below = [file for file in commit.files if file.startswith(prefix)]
        if not path.is_root and not below:
            raise NotFoundError(f"tree {path} not found at {ref}")
        entries: dict[str, EntryKind] = {}
        for file in below:
            parts = file[len(prefix) :].split("/")
            depth = len(parts) if recursive else 1
            for i in range(1, min(depth, len(parts)) + 1):
                kind = EntryKind.FILE if i == len(parts) else EntryKind.DIRECTORY
                entries[prefix + "/".join(parts[:i])] = kind
        return [TreeEntry(RepoPath(p), kind) for p, kind in sorted(entries.items())]

    def archive(self, sha: str, *, max_bytes: int) -> RepoArchive:
        """Every file at ``sha``; refused when larger than ``max_bytes``."""
        commit = self.resolve(sha)
        archive = RepoArchive(commit.id, {p: c.encode() for p, c in commit.files.items()})
        if archive.size > max_bytes:
            raise InvalidRequestError(f"the archive of {sha[:8]} is larger than {max_bytes} bytes")
        return archive

    # ── Commits ─────────────────────────────────────────────────────────────

    def resolve(self, ref: str) -> CommitRecord:
        """The commit a branch or a (short) sha names."""
        if ref in self.branches:
            return self.commits[self.branches[ref]]
        return self.commit_by_sha(ref)

    def file_commits_at(self) -> Callable[[str], Mapping[str, str] | None]:
        """Each file's last change as of a commit; ``None`` for a commit GitLab cannot find."""

        def at(sha: str) -> Mapping[str, str] | None:
            try:
                return self.commit_by_sha(sha).file_commits
            except NotFoundError:
                return None

        return at

    def commit_by_sha(self, sha: str) -> CommitRecord:
        """The commit a sha of at least 7 characters names alone."""
        if len(sha) >= 7:
            matches = [c for cid, c in self.commits.items() if cid.startswith(sha)]
            if len(matches) == 1:
                return matches[0]
        raise NotFoundError(f"ref {sha} not found")

    def branch_head(self, branch: str) -> CommitRecord:
        """The commit at the head of ``branch``."""
        if branch not in self.branches:
            raise NotFoundError(f"branch {branch} not found")
        return self.commits[self.branches[branch]]

    def new_commit(
        self,
        *,
        parents: tuple[str, ...],
        files: Mapping[str, str],
        origins: Sequence[CommitRecord],
        message: str,
        author: CommitAuthor | None = None,
    ) -> CommitRecord:
        """Record a commit. A file identical to one in ``origins`` keeps that file's last commit."""
        sequence = next(self.sequence)
        commit_id = hashlib.sha1(
            f"fake-commit-{sequence}".encode(), usedforsecurity=False
        ).hexdigest()
        file_commits: dict[str, str] = {}
        for path, content in files.items():
            origin = next((o for o in origins if o.files.get(path) == content), None)
            file_commits[path] = origin.file_commits[path] if origin else commit_id
        commit = CommitRecord(
            id=commit_id,
            parents=parents,
            files=dict(files),
            file_commits=file_commits,
            title=message.splitlines()[0] if message else "",
            message=message,
            authored_at=self.clock(),
            sequence=sequence,
            author=author,
        )
        self.commits[commit_id] = commit
        return commit

    def commit(
        self,
        *,
        branch: str,
        message: str,
        changes: Sequence[FileChange],
        start_branch: str | None,
        author: CommitAuthor | None,
    ) -> CommitRecord:
        """Commit ``changes`` to ``branch`` (made from ``start_branch``), all or nothing."""
        if not changes:
            raise InvalidRequestError("a commit needs at least one change")
        if start_branch is not None and branch not in self.branches:
            base = self.resolve(start_branch)
        elif branch in self.branches:
            base = self.commits[self.branches[branch]]
        else:
            raise NotFoundError(f"branch {branch} not found")
        files = dict(base.files)
        for change in changes:
            apply_change(files, base.file_commits, change, self.file_commits_at())
        commit = self.new_commit(
            parents=(base.id,), files=files, origins=(base,), message=message, author=author
        )
        self.branches[branch] = commit.id
        return commit

    def history(self, ref: str, path: RepoPath | None) -> list[CommitRecord]:
        """The commits ``ref`` reaches, newest first; with ``path``, ``git log -- <path>``'s."""
        reachable = self.ancestors(self.resolve(ref).id)
        commits = sorted(
            (self.commits[c] for c in reachable),
            key=lambda c: (c.authored_at, c.sequence),
            reverse=True,
        )
        if path is not None:
            commits = [c for c in commits if self.touches(c, path)]
        return commits

    def commit_diff(self, sha: str) -> list[FileDiff]:
        """What one commit changed, against its first parent."""
        commit = self.commit_by_sha(sha)
        parent = self.commits[commit.parents[0]].files if commit.parents else {}
        return diff_trees(parent, commit.files)

    # ── Git's rules ─────────────────────────────────────────────────────────

    def ancestors(self, commit_id: str) -> set[str]:
        """The commit and every commit it descends from."""
        seen: set[str] = set()
        stack = [commit_id]
        while stack:
            current = stack.pop()
            if current not in seen:
                seen.add(current)
                stack.extend(self.commits[current].parents)
        return seen

    def merge_base(self, target: CommitRecord, source: CommitRecord) -> CommitRecord:
        """The newest commit both descend from."""
        common = self.ancestors(target.id) & self.ancestors(source.id)
        return max((self.commits[c] for c in common), key=lambda c: c.sequence)

    def three_way(self, target: CommitRecord, source: CommitRecord) -> dict[str, str] | None:
        """Apply what ``source`` changed since the merge base onto ``target``; None on conflict."""
        base = self.merge_base(target, source).files
        merged = dict(target.files)
        for path in set(base) | set(source.files):
            ours, theirs, ancestor = target.files.get(path), source.files.get(path), base.get(path)
            if theirs == ancestor:
                continue
            if ours != ancestor and ours != theirs:
                return None
            if theirs is None:
                merged.pop(path, None)
            else:
                merged[path] = theirs
        return merged

    def touches(self, commit: CommitRecord, path: RepoPath) -> bool:
        """Whether ``git log -- <path>`` lists ``commit``.

        Git's default history simplification skips a merge whose ``path`` is
        identical to any one parent's, so after an MR merges, a file's history
        starts with the branch commit that changed it, not the merge commit,
        and agrees with the file's ``last_commit_id``.
        """
        parents = [self.commits[p].files for p in commit.parents] or [{}]
        return all(changed_within(parent, commit.files, path) for parent in parents)

    # ── Merge requests ──────────────────────────────────────────────────────

    def merge_request(self, iid: int) -> MergeRequestRecord:
        """The merge request ``!iid``."""
        if iid not in self.merge_requests:
            raise NotFoundError(f"merge request !{iid} not found")
        return self.merge_requests[iid]

    def open_merge_request(self, request: NewMergeRequest) -> MergeRequestRecord:
        """Open ``request``: both branches must exist, and no open MR join them already."""
        for branch in (request.source_branch, request.target_branch):
            if branch not in self.branches:
                raise NotFoundError(f"branch {branch} not found")
        for existing in self.merge_requests.values():
            if (
                existing.state is MRState.OPENED
                and existing.request.source_branch == request.source_branch
                and existing.request.target_branch == request.target_branch
            ):
                raise AlreadyExistsError(
                    f"an open merge request already exists for {request.source_branch}: "
                    f"!{existing.iid}"
                )
        now = self.clock()
        mr = MergeRequestRecord(
            iid=self.next_iid,
            request=request,
            state=MRState.OPENED,
            created_at=now,
            updated_at=now,
        )
        self.merge_requests[mr.iid] = mr
        self.next_iid += 1
        return mr

    def merge_requests_where(
        self, *, state: MRState | None, labels: Sequence[str]
    ) -> list[MergeRequestRecord]:
        """The merge requests in ``state`` (any, for ``None``) with every label, newest first."""
        matching = [
            mr
            for mr in self.merge_requests.values()
            if (state is None or mr.state is state) and set(labels) <= set(mr.request.labels)
        ]
        matching.sort(key=lambda mr: (mr.created_at, mr.iid), reverse=True)
        return matching

    def merge_request_diff(self, iid: int) -> list[FileDiff]:
        """What a merge request changes: frozen once it stops being open."""
        mr = self.merge_request(iid)
        if mr.final_diff is not None:
            return list(mr.final_diff)
        return self.open_diff(mr)

    def open_diff(self, mr: MergeRequestRecord) -> list[FileDiff]:
        """What an open merge request changes: its source against the merge base."""
        source = self.branch_head(mr.request.source_branch)
        target = self.branch_head(mr.request.target_branch)
        return diff_trees(self.merge_base(target, source).files, source.files)

    def approve(self, iid: int, username: str) -> None:
        """``username`` approves the open merge request ``!iid``."""
        mr = self.merge_request(iid)
        if mr.state is not MRState.OPENED:
            raise NotMergeableError(f"merge request !{iid} is {mr.state}")
        mr.approvals.add(username)

    def merge(self, iid: int, *, sha: str | None) -> tuple[MergeRequestRecord, str]:
        """Merge ``!iid`` (its source must still be at ``sha``); the MR, and the head it merged."""
        mr = self.merge_request(iid)
        if mr.state is not MRState.OPENED:
            raise NotMergeableError(f"merge request !{iid} is {mr.state}")
        source = self.branch_head(mr.request.source_branch)
        if sha is not None and sha != source.id:
            raise RevisionConflictError(f"source branch moved: expected {sha}, is {source.id}")
        target = self.branch_head(mr.request.target_branch)
        merged = self.three_way(target, source)
        if merged is None:
            raise NotMergeableError(f"merge request !{iid} has conflicts")
        mr.final_diff = self.open_diff(mr)
        commit = self.new_commit(
            parents=(target.id, source.id),
            files=merged,
            origins=(target, source),
            message=f"Merge branch '{mr.request.source_branch}' into '{mr.request.target_branch}'",
        )
        self.branches[mr.request.target_branch] = commit.id
        now = self.clock()
        mr.state, mr.merged_at, mr.updated_at = MRState.MERGED, now, now
        if mr.request.remove_source_branch:
            del self.branches[mr.request.source_branch]
        return mr, source.id

    def close(self, iid: int) -> MergeRequestRecord:
        """Close the open merge request ``!iid``; its diff is frozen as it is."""
        mr = self.merge_request(iid)
        if mr.state is not MRState.OPENED:
            raise NotMergeableError(f"merge request !{iid} is {mr.state}")
        mr.final_diff = self.open_diff(mr)
        mr.state, mr.updated_at = MRState.CLOSED, self.clock()
        return mr
