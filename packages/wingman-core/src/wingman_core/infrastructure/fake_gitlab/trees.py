"""The fake GitLab's file trees, ``{path: content}``: a change, a diff, what a path covers."""

from __future__ import annotations

import difflib
import itertools
from collections.abc import Callable, Mapping

from wingman_core.domain.errors import AlreadyExistsError, NotFoundError, RevisionConflictError
from wingman_core.domain.git import ChangeKind, FileChange, FileDiff, RepoPath


def changed_within(before: Mapping[str, str], after: Mapping[str, str], path: RepoPath) -> bool:
    """Whether any file at or under ``path`` differs between two trees."""
    return any(
        before.get(p) != after.get(p) and RepoPath(p).is_within(path)
        for p in set(before) | set(after)
    )


def _changed_since(
    key: str, file_commits: Mapping[str, str], then: Mapping[str, str] | None
) -> bool:
    """GitLab's ``last_commit_id`` check (``Files::BaseService#file_has_changed?``).

    The file's last change on the branch must be its last change as of the
    commit the caller names. So any commit the file was read at works as the
    guard, not only the file's own last commit. A commit GitLab cannot find,
    or one without the file, passes.
    """
    if then is None or key not in then:
        return False
    return file_commits.get(key) != then[key]


def apply_change(
    files: dict[str, str],
    file_commits: Mapping[str, str],
    change: FileChange,
    file_commits_at: Callable[[str], Mapping[str, str] | None],
) -> None:
    """Apply one change in place, with GitLab's failure modes."""
    key = str(change.path)
    if change.kind is ChangeKind.CREATE:
        if key in files:
            raise AlreadyExistsError(f"a file with this name already exists: {key}")
        files[key] = change.content or ""
        return
    if change.kind is ChangeKind.MOVE:
        old = str(change.previous_path)
        if old not in files:
            raise NotFoundError(f"a file with this name doesn't exist: {old}")
        if key in files:
            raise AlreadyExistsError(f"a file with this name already exists: {key}")
        content = files.pop(old)
        files[key] = content if change.content is None else change.content
        return
    if key not in files:
        raise NotFoundError(f"a file with this name doesn't exist: {key}")
    if change.last_commit_id is not None and _changed_since(
        key, file_commits, file_commits_at(change.last_commit_id)
    ):
        raise RevisionConflictError(f"{key} has changed since {change.last_commit_id[:8]}")
    if change.kind is ChangeKind.DELETE:
        del files[key]
    else:
        files[key] = change.content or ""


def diff_trees(old: Mapping[str, str], new: Mapping[str, str]) -> list[FileDiff]:
    """Per-file unified diffs between two trees, sorted by path; renames are not detected."""
    diffs: list[FileDiff] = []
    for path in sorted(set(old) | set(new)):
        before, after = old.get(path), new.get(path)
        if before == after:
            continue
        lines = difflib.unified_diff(
            (before or "").splitlines(keepends=True), (after or "").splitlines(keepends=True), n=3
        )
        body = "".join(itertools.islice(lines, 2, None))
        repo_path = RepoPath(path)
        diffs.append(
            FileDiff(
                old_path=repo_path,
                new_path=repo_path,
                new_file=before is None,
                deleted_file=after is None,
                renamed_file=False,
                diff=body,
            )
        )
    return diffs
