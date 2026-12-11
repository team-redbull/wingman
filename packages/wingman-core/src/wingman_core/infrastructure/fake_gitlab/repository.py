"""A fake project's records, and Git's rules over them.

What InMemoryGitLab keeps of each project (its branches, commits with full
file trees, merge requests), and what Git decides from them: which commit a
ref names, a commit's ancestors, the merge base, a three-way merge, and
whether ``git log -- <path>`` lists a commit.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import CommitAuthor, FileDiff, Project, RepoPath
from wingman_core.domain.merge_request import MRState, NewMergeRequest
from wingman_core.infrastructure.fake_gitlab.trees import changed_within, diff_trees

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
    visibility: Visibility = "private"
    branches: dict[str, str] = field(default_factory=dict)
    commits: dict[str, CommitRecord] = field(default_factory=dict)
    merge_requests: dict[int, MergeRequestRecord] = field(default_factory=dict)
    next_iid: int = 1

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

    def merge_request(self, iid: int) -> MergeRequestRecord:
        """The merge request ``!iid``."""
        if iid not in self.merge_requests:
            raise NotFoundError(f"merge request !{iid} not found")
        return self.merge_requests[iid]

    def new_commit(
        self,
        *,
        sequence: int,
        authored_at: datetime,
        parents: tuple[str, ...],
        files: Mapping[str, str],
        origins: Sequence[CommitRecord],
        message: str,
        author: CommitAuthor | None = None,
    ) -> CommitRecord:
        """Record a commit. A file identical to one in ``origins`` keeps that file's last commit."""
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
            authored_at=authored_at,
            sequence=sequence,
            author=author,
        )
        self.commits[commit_id] = commit
        return commit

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

    def open_diff(self, mr: MergeRequestRecord) -> list[FileDiff]:
        """What an open merge request changes: its source against the merge base."""
        source = self.branch_head(mr.request.source_branch)
        target = self.branch_head(mr.request.target_branch)
        return diff_trees(self.merge_base(target, source).files, source.files)
