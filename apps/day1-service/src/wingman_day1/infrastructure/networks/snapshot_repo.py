"""Another network's files as a read-only ``RepoReads`` (ADR-0081): its copy, held in memory.

The same use cases that read this network's repos read an imported copy
through it, so an imported cluster or flavor is described by exactly the code
that describes a local one. It holds the files the export carried, each with
its own last change, the folders the export listed, and a flavor's older
versions as its file's history (one commit per version). It has no merge
requests and no other history: those stay in the other network.
"""

from __future__ import annotations

import datetime as dt
import hashlib
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import (
    Commit,
    EntryKind,
    FileContent,
    FileDiff,
    Project,
    RepoPath,
    TreeEntry,
)
from wingman_core.domain.merge_request import MergeRequest, MRState

_EPOCH = dt.datetime(1970, 1, 1, tzinfo=dt.UTC)
UNKNOWN_COMMIT = "0" * 40
"""A file the export carried with no last change: its read is at no known commit."""


@dataclass(frozen=True, slots=True)
class SnapshotFile:
    """One file of the copy: its text, its own last change, its older versions."""

    text: str
    last_change: Commit | None = None
    versions: tuple[tuple[Commit, str], ...] = ()
    """Older texts, newest first, each at a commit of its own (a flavor's versions)."""


def version_commit(path: str, version: str, like: Commit | None) -> Commit:
    """The commit an older ``version`` of a flavor is read at: an id of its own, not a real one."""
    digest = hashlib.sha1(f"{path}@{version}".encode(), usedforsecurity=False).hexdigest()
    return Commit(
        id=digest,
        short_id=digest[:8],
        title=f"version {version}",
        message=f"version {version}",
        author_name=like.author_name if like else "",
        author_email=like.author_email if like else "",
        authored_at=like.authored_at if like else _EPOCH,
        web_url="",
    )


class SnapshotRepository:
    """``RepoReads`` over a copy's files; nothing is ever written, nothing expires."""

    def __init__(
        self,
        *,
        name: str,
        files: Mapping[str, SnapshotFile],
        directories: Iterable[str] = (),
    ) -> None:
        """``name`` says whose copy (``network2/day1``); ``directories`` adds empty folders."""
        self._project = Project(id=0, path_with_namespace=name, default_branch="main", web_url="")
        self._files = dict(files)
        self._directories = {d for d in directories if d}

    async def project(self) -> Project:
        """See RepoReads.project: no project of this network; its web URL is empty."""
        return self._project

    async def tree(self, path: RepoPath, *, recursive: bool = False) -> list[TreeEntry]:
        """See RepoReads.tree: the files and the folders under ``path``."""
        base = path.value
        prefix = f"{base}/" if base else ""
        entries: dict[str, EntryKind] = {}
        for file in self._files:
            if file.startswith(prefix):
                self._add(entries, file, prefix, EntryKind.FILE, recursive=recursive)
        for folder in self._directories:
            if folder.startswith(prefix):
                self._add(entries, folder, prefix, EntryKind.DIRECTORY, recursive=recursive)
        if not entries and base not in self._directories:
            raise NotFoundError(f"{base or '/'} does not exist in the imported copy")
        return [TreeEntry(RepoPath(p), kind) for p, kind in sorted(entries.items())]

    @staticmethod
    def _add(
        entries: dict[str, EntryKind], path: str, prefix: str, kind: EntryKind, *, recursive: bool
    ) -> None:
        """``path`` and the folders between ``prefix`` and it (only the first, not recursive)."""
        parts = path[len(prefix) :].split("/")
        depth = len(parts) if recursive else 1
        for i in range(1, min(depth, len(parts)) + 1):
            entry = prefix + "/".join(parts[:i])
            entries[entry] = kind if i == len(parts) else EntryKind.DIRECTORY

    async def read(self, path: RepoPath, *, ref: str | None = None) -> FileContent:
        """See RepoReads.read: at the copy, or at one of a file's older versions' commits."""
        file = self._files.get(path.value)
        if file is None:
            raise NotFoundError(f"{path} does not exist in the imported copy")
        if ref is None:
            commit = file.last_change.id if file.last_change else UNKNOWN_COMMIT
            return FileContent(path=path, ref="main", content=file.text, last_commit_id=commit)
        if file.last_change is not None and ref == file.last_change.id:
            return FileContent(path=path, ref=ref, content=file.text, last_commit_id=ref)
        for commit, text in file.versions:
            if commit.id == ref:
                return FileContent(path=path, ref=ref, content=text, last_commit_id=ref)
        raise NotFoundError(f"{path} does not exist at {ref} in the imported copy")

    async def last_change(self, path: RepoPath) -> Commit | None:
        """See RepoReads.last_change: as the export carried it."""
        file = self._files.get(path.value)
        return file.last_change if file else None

    async def changed_since(self, path: RepoPath, commit_id: str) -> bool:
        """See RepoReads.changed_since: unknown, so changed (nothing writes through a copy)."""
        return True

    async def history(self, path: RepoPath, *, limit: int = 50) -> list[Commit]:
        """See RepoReads.history: its last change, then its older versions' commits."""
        file = self._files.get(path.value)
        if file is None:
            return []
        found = [file.last_change] if file.last_change else []
        return [*found, *(commit for commit, _ in file.versions)][:limit]

    async def commits(self, *, limit: int) -> list[Commit]:
        """See RepoReads.commits: none; the history stays in the other network."""
        return []

    async def commit(self, sha: str) -> Commit:
        """See RepoReads.commit: none is held."""
        raise NotFoundError(f"commit {sha} is not in the imported copy")

    async def commit_diff(self, sha: str) -> list[FileDiff]:
        """See RepoReads.commit_diff: none is held."""
        raise NotFoundError(f"commit {sha} is not in the imported copy")

    async def merge_requests(
        self, *, state: MRState | None, labels: Sequence[str] = (), limit: int = 100
    ) -> list[MergeRequest]:
        """See RepoReads.merge_requests: none; they stay in the other network."""
        return []

    async def merge_request_diff(self, merge_request: MergeRequest) -> list[FileDiff]:
        """See RepoReads.merge_request_diff: none is held."""
        return []

    def forget_files(self) -> None:
        """See RepoReads.forget_files: a copy never moves; the next import replaces it."""

    def forget_merge_requests(self) -> None:
        """See RepoReads.forget_merge_requests: it holds none."""
