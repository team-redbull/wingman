"""InMemoryGitLab: a GitLabPort with real semantics and no network.

It models what Wingman depends on, not all of GitLab: projects in groups,
branches, commits with full file trees, ``last_commit_id`` revision checks,
merge requests with per-project numbers, merges that change the target
branch, and conflicts. A project's visibility is modelled where Wingman
depends on it, in ``access_level``: a private project is not found by an
account with no access to it, as GitLab answers 404 there. Other reads answer
every account. The contract suite runs the same tests against this
and against a real GitLab, so a behaviour asserted here is a behaviour GitLab
has (ADR-0005). It is not a mock: there is nothing to configure per test,
only state to seed.

This module is the GitLab: its projects by id and path, its accounts and
their access (``access.py``), the seeding, and the port's answers. What
GitLab does inside one project is that project's ``repository.py``.
"""

from __future__ import annotations

import copy
import itertools
from collections.abc import Mapping, Sequence
from dataclasses import replace

from wingman_core.domain.errors import AlreadyExistsError, InvalidRequestError, NotFoundError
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
from wingman_core.infrastructure.fake_gitlab.access import Memberships
from wingman_core.infrastructure.fake_gitlab.repository import (
    CommitRecord,
    MergeRequestRecord,
    ProjectRecord,
    Visibility,
)
from wingman_core.ports.clock import Clock, system_clock


class InMemoryGitLab:
    """A GitLabPort backed by dictionaries. Not thread-safe; one event loop only."""

    def __init__(
        self,
        *,
        clock: Clock = system_clock,
        username: str = "wingman-bot",
        email: str = "wingman-bot@example.invalid",
        base_url: str = "http://gitlab.fake",
    ) -> None:
        """Start empty; add projects with :meth:`create_project`."""
        self._clock = clock
        self._username = username
        self._email = email
        self._base_url = base_url.rstrip("/")
        self._projects: dict[int, ProjectRecord] = {}
        self._by_path: dict[str, int] = {}
        self._moved: dict[str, int] = {}
        """Old paths of renamed projects; GitLab keeps them as redirects."""
        self._members = Memberships()
        self._ids = itertools.count(1)
        self._sequence = itertools.count(1)

    # ── Seeding (not part of the port) ──────────────────────────────────────

    def create_project(
        self,
        path_with_namespace: str,
        files: Mapping[str, str] | None = None,
        *,
        default_branch: str = "main",
        message: str = "Initial commit",
        visibility: Visibility = "private",
    ) -> Project:
        """Create a project whose default branch holds ``files`` in one commit.

        Private by default, as a project in a private group is.
        """
        if path_with_namespace in self._by_path:
            raise AlreadyExistsError(f"project {path_with_namespace} already exists")
        project_id = next(self._ids)
        project = Project(
            id=project_id,
            path_with_namespace=path_with_namespace,
            default_branch=default_branch,
            web_url=f"{self._base_url}/{path_with_namespace}",
        )
        record = ProjectRecord(
            project=project, clock=self._clock, sequence=self._sequence, visibility=visibility
        )
        self._projects[project_id] = record
        self._by_path[path_with_namespace] = project_id
        self._members.set_project_role(project_id, self._username, AccessLevel.OWNER)
        tree = {str(RepoPath(path)): content for path, content in (files or {}).items()}
        root = record.new_commit(parents=(), files=tree, origins=(), message=message)
        record.branches[default_branch] = root.id
        return project

    def create_project_branch(
        self, project_id: int, branch: str, files: Mapping[str, str]
    ) -> Branch:
        """Create ``branch`` off the default branch with exactly ``files``, in one commit."""
        record = self._project(project_id)
        if branch in record.branches:
            raise AlreadyExistsError(f"branch {branch} already exists")
        base = record.commits[record.branches[record.project.default_branch]]
        tree = {str(RepoPath(path)): content for path, content in files.items()}
        commit = record.new_commit(
            parents=(base.id,), files=tree, origins=(base,), message=f"Release {branch}"
        )
        record.branches[branch] = commit.id
        return Branch(branch, commit.id)

    def rename_project(self, project_id: int, path_with_namespace: str) -> Project:
        """Move a project to a new path; the old one keeps finding it, as in GitLab."""
        record = self._project(project_id)
        if path_with_namespace in self._by_path:
            raise AlreadyExistsError(f"project {path_with_namespace} already exists")
        old = record.project.path_with_namespace
        del self._by_path[old]
        self._moved[old] = project_id
        self._moved.pop(path_with_namespace, None)
        self._by_path[path_with_namespace] = project_id
        record.project = replace(
            record.project,
            path_with_namespace=path_with_namespace,
            web_url=f"{self._base_url}/{path_with_namespace}",
        )
        return record.project

    def set_access_level(
        self, project_id: int, level: AccessLevel, *, username: str | None = None
    ) -> None:
        """Make ``username`` (default: this account) a project member at ``level``.

        This account owns every project it creates; ``AccessLevel.NONE``
        removes the membership, as removing a member in GitLab does.
        """
        self._project(project_id)
        self._members.set_project_role(project_id, username or self._username, level)

    def add_group_member(
        self, group: str, level: AccessLevel, *, username: str | None = None
    ) -> None:
        """Make ``username`` (default: this account) a member of ``group`` at ``level``."""
        self._members.groups[(group.strip("/"), username or self._username)] = level

    def share_project(self, project_id: int, group: str, level: AccessLevel) -> None:
        """Share the project with ``group`` at ``level``, as GitLab's "Invite a group" does.

        Each member of ``group`` (or of a group above it) gets the lower of
        ``level`` and its own role there. ``AccessLevel.NONE`` removes the share.
        """
        self._project(project_id)
        self._members.share(project_id, group, level)

    def as_account(self, username: str, *, email: str | None = None) -> InMemoryGitLab:
        """The same GitLab, acting as another account (for access tests)."""
        view = copy.copy(self)
        view._username = username
        view._email = email or f"{username}@example.invalid"
        return view

    def snapshot(self, project_id: int, ref: str) -> dict[str, str]:
        """Every file at ``ref`` as ``{path: content}``; for assertions in tests."""
        record = self._project(project_id)
        return dict(record.resolve(ref).files)

    def notes(self, ref: MergeRequestRef) -> list[str]:
        """The comments on a merge request, oldest first; for assertions in tests."""
        return list(self._project(ref.project_id).merge_request(ref.iid).notes)

    # ── Port: projects and files ────────────────────────────────────────────

    async def get_project(self, project: int | str) -> Project:
        """See GitLabPort.get_project."""
        if isinstance(project, str):
            found = self._by_path.get(project, self._moved.get(project))
            if found is None:
                raise NotFoundError(f"project {project} not found")
            project = found
        return self._project(project).project

    async def list_group_projects(self, group: str) -> list[Project]:
        """See GitLabPort.list_group_projects."""
        prefix = f"{group.strip('/')}/"
        found = [
            record.project
            for path, project_id in self._by_path.items()
            if path.startswith(prefix) and "/" not in path[len(prefix) :]
            for record in (self._projects[project_id],)
        ]
        if not found and not any(path.startswith(prefix) for path in self._by_path):
            raise NotFoundError(f"group {group} not found")
        return sorted(found, key=lambda p: p.path_with_namespace)

    async def access_level(self, project_id: int) -> AccessLevel:
        """See GitLabPort.access_level; a private project without access is not found."""
        record = self._project(project_id)
        level = self._members.level(record.project, self._username)
        if level is AccessLevel.NONE and record.visibility == "private":
            raise NotFoundError(f"project {project_id} not found")
        return level

    async def read_file(self, project_id: int, path: RepoPath, ref: str) -> FileContent:
        """See GitLabPort.read_file."""
        return self._project(project_id).read(path, ref)

    async def list_tree(
        self, project_id: int, path: RepoPath, ref: str, *, recursive: bool = False
    ) -> list[TreeEntry]:
        """See GitLabPort.list_tree."""
        return self._project(project_id).tree(path, ref, recursive=recursive)

    # ── Port: branches and commits ──────────────────────────────────────────

    async def list_branches(self, project_id: int) -> list[Branch]:
        """See GitLabPort.list_branches."""
        record = self._project(project_id)
        return [Branch(name, commit_id) for name, commit_id in sorted(record.branches.items())]

    async def get_branch(self, project_id: int, name: str) -> Branch:
        """See GitLabPort.get_branch."""
        record = self._project(project_id)
        if name not in record.branches:
            raise NotFoundError(f"branch {name} not found")
        return Branch(name, record.branches[name])

    async def read_archive(self, project_id: int, sha: str, *, max_bytes: int) -> RepoArchive:
        """See GitLabPort.read_archive."""
        return self._project(project_id).archive(sha, max_bytes=max_bytes)

    async def create_branch(self, project_id: int, name: str, ref: str) -> Branch:
        """See GitLabPort.create_branch."""
        record = self._project(project_id)
        if name in record.branches:
            raise AlreadyExistsError(f"branch {name} already exists")
        record.branches[name] = record.resolve(ref).id
        return Branch(name, record.branches[name])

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
        """See GitLabPort.commit."""
        record = self._project(project_id)
        commit = record.commit(
            branch=branch,
            message=message,
            changes=changes,
            start_branch=start_branch,
            author=author,
        )
        return self._commit_dto(record, commit)

    async def list_commits(
        self, project_id: int, *, ref: str, path: RepoPath | None = None, limit: int = 50
    ) -> list[Commit]:
        """See GitLabPort.list_commits."""
        record = self._project(project_id)
        return [self._commit_dto(record, c) for c in record.history(ref, path)[:limit]]

    async def get_commit(self, project_id: int, sha: str) -> Commit:
        """See GitLabPort.get_commit."""
        record = self._project(project_id)
        return self._commit_dto(record, record.commit_by_sha(sha))

    async def commit_diff(self, project_id: int, sha: str) -> list[FileDiff]:
        """See GitLabPort.commit_diff."""
        return self._project(project_id).commit_diff(sha)

    # ── Port: merge requests ────────────────────────────────────────────────

    async def create_merge_request(self, project_id: int, request: NewMergeRequest) -> MergeRequest:
        """See GitLabPort.create_merge_request."""
        record = self._project(project_id)
        return self._mr_dto(record, record.open_merge_request(request))

    async def get_merge_request(self, ref: MergeRequestRef) -> MergeRequest:
        """See GitLabPort.get_merge_request."""
        record = self._project(ref.project_id)
        return self._mr_dto(record, record.merge_request(ref.iid))

    async def list_merge_requests(
        self,
        project_id: int,
        *,
        state: MRState | None = MRState.OPENED,
        labels: Sequence[str] = (),
        limit: int = 100,
    ) -> list[MergeRequest]:
        """See GitLabPort.list_merge_requests."""
        record = self._project(project_id)
        matching = record.merge_requests_where(state=state, labels=labels)
        return [self._mr_dto(record, mr) for mr in matching[:limit]]

    async def merge_request_diff(self, ref: MergeRequestRef) -> list[FileDiff]:
        """See GitLabPort.merge_request_diff."""
        return self._project(ref.project_id).merge_request_diff(ref.iid)

    async def approve_merge_request(self, ref: MergeRequestRef) -> None:
        """See GitLabPort.approve_merge_request."""
        self._project(ref.project_id).approve(ref.iid, self._username)

    async def merge_merge_request(
        self, ref: MergeRequestRef, *, sha: str | None = None
    ) -> MergeRequest:
        """See GitLabPort.merge_merge_request."""
        record = self._project(ref.project_id)
        mr, merged_head = record.merge(ref.iid, sha=sha)
        return self._mr_dto(record, mr, sha=merged_head)

    async def close_merge_request(self, ref: MergeRequestRef) -> MergeRequest:
        """See GitLabPort.close_merge_request."""
        record = self._project(ref.project_id)
        return self._mr_dto(record, record.close(ref.iid))

    async def comment_on_merge_request(self, ref: MergeRequestRef, body: str) -> None:
        """See GitLabPort.comment_on_merge_request."""
        mr = self._project(ref.project_id).merge_request(ref.iid)
        if not body.strip():
            raise InvalidRequestError("a comment needs a body")
        mr.notes.append(body)

    # ── Internals ───────────────────────────────────────────────────────────

    def _project(self, project_id: int) -> ProjectRecord:
        if project_id not in self._projects:
            raise NotFoundError(f"project {project_id} not found")
        return self._projects[project_id]

    def _commit_dto(self, record: ProjectRecord, commit: CommitRecord) -> Commit:
        return Commit(
            id=commit.id,
            short_id=commit.id[:8],
            title=commit.title,
            message=commit.message,
            author_name=commit.author.name if commit.author else self._username,
            author_email=commit.author.email if commit.author else self._email,
            authored_at=commit.authored_at,
            web_url=f"{record.project.web_url}/-/commit/{commit.id}",
            parent_ids=commit.parents,
        )

    def _mr_dto(
        self, record: ProjectRecord, mr: MergeRequestRecord, *, sha: str | None = None
    ) -> MergeRequest:
        request = mr.request
        has_conflicts = False
        if mr.state is MRState.OPENED:
            source = record.branch_head(request.source_branch)
            target = record.branch_head(request.target_branch)
            has_conflicts = record.three_way(target, source) is None
            sha = source.id
        return MergeRequest(
            ref=MergeRequestRef(record.project.id, mr.iid),
            title=request.title,
            description=request.description,
            state=mr.state,
            source_branch=request.source_branch,
            target_branch=request.target_branch,
            author_username=self._username,
            labels=tuple(sorted(request.labels)),
            web_url=f"{record.project.web_url}/-/merge_requests/{mr.iid}",
            created_at=mr.created_at,
            updated_at=mr.updated_at,
            merged_at=mr.merged_at,
            sha=sha or "",
            has_conflicts=has_conflicts,
        )
