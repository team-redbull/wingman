"""A GitLab project's cached reads (ADR-0011, ADR-0035).

GitLab itself is ``wingman_core.ports.gitlab.GitLabPort``; :class:`RepoReads`
is the cached read side of one project on top of it.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from wingman_core.domain.git import Commit, FileContent, FileDiff, Project, RepoPath, TreeEntry
from wingman_core.domain.merge_request import MergeRequest, MRState


class RepoReads(Protocol):
    """Cached reads of one GitLab project (ADR-0011).

    Reads without a ``ref`` are at the project's default branch. Every method
    raises the ``wingman_core.domain.errors`` types; a missing file or
    directory is ``NotFoundError``.
    """

    async def project(self) -> Project:
        """The project, including its default branch."""
        ...

    async def tree(self, path: RepoPath, *, recursive: bool = False) -> list[TreeEntry]:
        """Entries under ``path`` at the default branch."""
        ...

    async def read(self, path: RepoPath, *, ref: str | None = None) -> FileContent:
        """A file's content and the commit it was read at (its ``last_commit_id``)."""
        ...

    async def last_change(self, path: RepoPath) -> Commit | None:
        """The newest commit that changed ``path``, as of the commit files are read at.

        A read's ``last_commit_id`` is that commit, not the file's own last
        change (ADR-0035); this is the file's own, for "changed by, at".
        """
        ...

    async def changed_since(self, path: RepoPath, commit_id: str) -> bool:
        """Whether ``path`` changed on the default branch after ``commit_id``.

        GitLab's own write guard asks the same (ADR-0035). An unknown commit
        counts as changed: Wingman asks for a reload rather than guess.
        """
        ...

    async def history(self, path: RepoPath, *, limit: int = 50) -> list[Commit]:
        """Commits on the default branch that changed ``path``, newest first."""
        ...

    async def commits(self, *, limit: int) -> list[Commit]:
        """The newest commits on the default branch."""
        ...

    async def commit(self, sha: str) -> Commit:
        """One commit (immutable, so cached for its key's TTL)."""
        ...

    async def commit_diff(self, sha: str) -> list[FileDiff]:
        """What one commit changed."""
        ...

    async def merge_requests(
        self, *, state: MRState | None, labels: Sequence[str] = (), limit: int = 100
    ) -> list[MergeRequest]:
        """Merge requests, newest first."""
        ...

    async def merge_request_diff(self, merge_request: MergeRequest) -> list[FileDiff]:
        """What an open merge request changes, at its head ``sha``.

        GitLab computes an MR's stored diff in the background, so a new MR's
        may be empty for a moment.
        """
        ...

    def forget_files(self) -> None:
        """Drop cached files, trees and history: the default branch (or a branch) moved."""
        ...

    def forget_merge_requests(self) -> None:
        """Drop cached merge-request lists: one was opened, updated, merged or closed."""
        ...
