"""GitLab's JSON as domain types, and a commit's changes as GitLab's actions (ADR-0002)."""

from __future__ import annotations

import io
import tarfile
import zlib
from datetime import datetime
from typing import Any

from wingman_core.domain.errors import InvalidRequestError
from wingman_core.domain.git import Commit, FileChange, FileDiff, Project, RepoArchive, RepoPath
from wingman_core.domain.merge_request import MergeRequest, MergeRequestRef, MRState

JSON = Any
"""A decoded GitLab JSON value; narrowed by the parsers below."""


def _time(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def project_from(raw: JSON) -> Project:
    """A project as ``GET /projects/:id`` answers it."""
    return Project(
        id=raw["id"],
        path_with_namespace=raw["path_with_namespace"],
        default_branch=raw.get("default_branch") or "main",
        web_url=raw["web_url"],
    )


def commit_from(raw: JSON) -> Commit:
    """A commit as GitLab answers it; one without a date is refused."""
    authored_at = _time(raw.get("authored_date") or raw.get("created_at"))
    if authored_at is None:
        raise InvalidRequestError(f"commit {raw.get('id')} has no date")
    return Commit(
        id=raw["id"],
        short_id=raw["short_id"],
        title=raw["title"],
        message=raw["message"],
        author_name=raw["author_name"],
        author_email=raw["author_email"],
        authored_at=authored_at,
        web_url=raw["web_url"],
        parent_ids=tuple(raw.get("parent_ids") or ()),
    )


def file_diff_from(raw: JSON) -> FileDiff:
    """One file of a commit's, a compare's or a merge request's diff."""
    return FileDiff(
        old_path=RepoPath(raw["old_path"]),
        new_path=RepoPath(raw["new_path"]),
        new_file=raw["new_file"],
        deleted_file=raw["deleted_file"],
        renamed_file=raw["renamed_file"],
        diff=raw["diff"],
    )


def merge_request_from(raw: JSON) -> MergeRequest:
    """A merge request as GitLab answers it; one without timestamps is refused."""
    created_at = _time(raw["created_at"])
    updated_at = _time(raw["updated_at"])
    if created_at is None or updated_at is None:
        raise InvalidRequestError(f"merge request {raw.get('iid')} has no timestamps")
    return MergeRequest(
        ref=MergeRequestRef(raw["project_id"], raw["iid"]),
        title=raw["title"],
        description=raw.get("description") or "",
        state=MRState(raw["state"]),
        source_branch=raw["source_branch"],
        target_branch=raw["target_branch"],
        author_username=raw["author"]["username"],
        labels=tuple(sorted(raw.get("labels") or ())),
        web_url=raw["web_url"],
        created_at=created_at,
        updated_at=updated_at,
        merged_at=_time(raw.get("merged_at")),
        sha=raw.get("sha") or "",
        has_conflicts=bool(raw.get("has_conflicts")),
    )


def action_for(change: FileChange) -> dict[str, JSON]:
    """``change`` as one of a commit's ``actions``."""
    action: dict[str, JSON] = {"action": str(change.kind), "file_path": str(change.path)}
    if change.content is not None:
        action["content"] = change.content
        action["encoding"] = "text"
    if change.previous_path is not None:
        action["previous_path"] = str(change.previous_path)
    if change.last_commit_id is not None:
        action["last_commit_id"] = change.last_commit_id
    return action


def archive_from(data: bytes, sha: str, *, max_bytes: int) -> RepoArchive:
    """The files of a GitLab ``archive.tar.gz``, without its top folder (``<project>-<sha>/``).

    Nothing touches the disk. Directories and anything that is not a file or a
    symlink are skipped, and reading stops once the files pass ``max_bytes``.
    """
    files: dict[str, bytes] = {}
    total = 0
    try:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
            for member in tar:
                path = member.name.partition("/")[2]
                if not path:
                    continue
                if member.issym():
                    files[path] = member.linkname.encode()
                elif member.isfile():
                    total += member.size
                    if total > max_bytes:
                        raise InvalidRequestError(
                            f"the archive of {sha[:8]} is larger than {max_bytes} bytes"
                        )
                    extracted = tar.extractfile(member)
                    files[path] = extracted.read() if extracted is not None else b""
    except (tarfile.TarError, OSError, EOFError, zlib.error) as exc:
        raise InvalidRequestError(f"the archive of {sha[:8]} is not a readable tar.gz") from exc
    return RepoArchive(sha, files)
