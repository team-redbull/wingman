"""GitLabHttpAdapter: GitLabPort over GitLab's REST API v4, on httpx.AsyncClient.

Why httpx and not python-gitlab (ADR-0002): python-gitlab is synchronous, so
the old client wrapped every call in a thread, had no timeout, and any call a
developer forgot to wrap blocked the event loop (health checks timed out).
This adapter is natively async, has a timeout on every request, and returns
domain types instead of dicts.

Retry policy (ADR-0006): a read is retried on 429, 502, 503, 504 and on
transport errors, with backoff. A write is never retried: a commit or a merge
that timed out may have happened, so the adapter raises AmbiguousWriteError
and the caller re-reads.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
from collections.abc import Sequence
from typing import Final
from urllib.parse import quote

import httpx

from wingman_core.domain.errors import (
    InvalidRequestError,
    NotFoundError,
    NotMergeableError,
    RevisionConflictError,
)
from wingman_core.domain.git import (
    AccessLevel,
    Branch,
    Commit,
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
from wingman_core.domain.merge_request import (
    MergeRequest,
    MergeRequestRef,
    MRState,
    NewMergeRequest,
)
from wingman_core.infrastructure.gitlab.http import GitLabHttp, Sleep
from wingman_core.infrastructure.gitlab.parse import (
    JSON,
    action_for,
    archive_from,
    commit_from,
    file_diff_from,
    merge_request_from,
    project_from,
)

_MERGE_CHECKING: Final = frozenset({"checking", "unchecked", "preparing", "approvals_syncing"})


class GitLabHttpAdapter:
    """A GitLabPort for one GitLab instance and one access token."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        sleep: Sleep = asyncio.sleep,
        read_attempts: int = 3,
        backoff_seconds: float = 0.25,
        merge_wait_attempts: int = 20,
    ) -> None:
        """Wrap a client whose ``base_url`` is ``<gitlab>/api/v4`` and that sends the token.

        Build the client with :func:`wingman_core.infrastructure.gitlab.http.build_client`.
        """
        if read_attempts < 1:
            raise ValueError("read_attempts must be at least 1")
        self._client = client
        self._http = GitLabHttp(
            client, sleep=sleep, read_attempts=read_attempts, backoff_seconds=backoff_seconds
        )
        self._sleep = sleep
        self._backoff = backoff_seconds
        self._merge_wait_attempts = merge_wait_attempts
        self._account_id: int | None = None

    async def aclose(self) -> None:
        """Close the underlying HTTP client."""
        await self._client.aclose()

    # ── Projects and files ──────────────────────────────────────────────────

    async def get_project(self, project: int | str) -> Project:
        """See GitLabPort.get_project.

        GitLab answers a renamed or moved project's old path with a 301 to
        ``/api/v4/projects/<id>``; that one redirect is followed. Others are not:
        GitLab's redirect for a file read through an old path appends the
        extension again (``values.yaml.yaml``) and so leads to a wrong 404, and
        every other read here takes the project id.
        """
        response = await self._http.read("GET", f"/projects/{_id(project)}", {}, follow_moved=True)
        return project_from(response.json())

    async def list_group_projects(self, group: str) -> list[Project]:
        """See GitLabPort.list_group_projects."""
        raw = await self._http.get_pages(
            f"/groups/{_id(group)}/projects",
            {"include_subgroups": "false", "order_by": "path", "sort": "asc", "archived": "false"},
        )
        return sorted((project_from(p) for p in raw), key=lambda p: p.path_with_namespace)

    async def access_level(self, project_id: int) -> AccessLevel:
        """See GitLabPort.access_level: ``GET /projects/:id``, plus its group shares.

        ``permissions.project_access`` is a direct project membership;
        ``permissions.group_access`` the highest membership in the project's
        group or a group above it. Either is ``null`` when the account has
        none, and neither counts a share. Each of ``shared_with_groups`` that
        could raise the level is read as the account's own role in that group
        (``GET /groups/:id/members/all/:user_id``, inherited roles included),
        capped by the share's ``group_access_level``.
        """
        raw = await self._http.get(f"/projects/{project_id}")
        permissions = raw.get("permissions") or {}
        level = max(
            AccessLevel.of((permissions.get(key) or {}).get("access_level"))
            for key in ("project_access", "group_access")
        )
        shares = sorted(
            (
                (AccessLevel.of(share.get("group_access_level")), int(share["group_id"]))
                for share in raw.get("shared_with_groups") or []
            ),
            reverse=True,
        )
        for cap, group_id in shares:
            if cap <= level:
                break
            level = max(level, min(cap, await self._group_role(group_id)))
        return level

    async def _group_role(self, group_id: int) -> AccessLevel:
        """This account's role in a group, inherited ones included; NONE without one."""
        try:
            raw = await self._http.get(f"/groups/{group_id}/members/all/{await self._user_id()}")
        except NotFoundError:
            return AccessLevel.NONE
        return AccessLevel.of(raw.get("access_level"))

    async def _user_id(self) -> int:
        """The token's user (``GET /user``), read once: a token's user never changes."""
        if self._account_id is None:
            self._account_id = int((await self._http.get("/user"))["id"])
        return self._account_id

    async def read_file(self, project_id: int, path: RepoPath, ref: str) -> FileContent:
        """See GitLabPort.read_file."""
        if path.is_root:
            raise InvalidRequestError("read_file needs a file path, not the repository root")
        raw = await self._http.get(
            f"/projects/{project_id}/repository/files/{quote(str(path), safe='')}", {"ref": ref}
        )
        try:
            content = base64.b64decode(raw["content"], validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError) as exc:
            raise InvalidRequestError(f"{path} at {ref} is not UTF-8 text") from exc
        return FileContent(
            path=path, ref=ref, content=content, last_commit_id=raw["last_commit_id"]
        )

    async def list_tree(
        self, project_id: int, path: RepoPath, ref: str, *, recursive: bool = False
    ) -> list[TreeEntry]:
        """See GitLabPort.list_tree."""
        params = {"ref": ref, "recursive": "true" if recursive else "false"}
        if not path.is_root:
            params["path"] = str(path)
        raw = await self._http.get_pages(f"/projects/{project_id}/repository/tree", params)
        if not raw and not path.is_root:
            # GitLab answers 200 [] for a path that does not exist; the port says NotFound.
            raise NotFoundError(f"tree {path} not found at {ref}")
        entries = [
            TreeEntry(RepoPath(e["path"]), EntryKind(e["type"]))
            for e in raw
            if e["type"] in ("blob", "tree")
        ]
        return sorted(entries, key=lambda e: e.path)

    # ── Branches and commits ────────────────────────────────────────────────

    async def list_branches(self, project_id: int) -> list[Branch]:
        """See GitLabPort.list_branches."""
        raw = await self._http.get_pages(f"/projects/{project_id}/repository/branches", {})
        return sorted((Branch(b["name"], b["commit"]["id"]) for b in raw), key=lambda b: b.name)

    async def get_branch(self, project_id: int, name: str) -> Branch:
        """See GitLabPort.get_branch."""
        raw = await self._http.get(
            f"/projects/{project_id}/repository/branches/{quote(name, safe='')}"
        )
        return Branch(raw["name"], raw["commit"]["id"])

    async def read_archive(self, project_id: int, sha: str, *, max_bytes: int) -> RepoArchive:
        """See GitLabPort.read_archive: ``/repository/archive.tar.gz?sha=``, read in memory."""
        response = await self._http.read(
            "GET",
            f"/projects/{project_id}/repository/archive.tar.gz",
            {"sha": sha},
            headers={"Accept": "application/gzip"},
        )
        if len(response.content) > max_bytes:
            raise InvalidRequestError(f"the archive of {sha[:8]} is larger than {max_bytes} bytes")
        return archive_from(response.content, sha, max_bytes=max_bytes)

    async def create_branch(self, project_id: int, name: str, ref: str) -> Branch:
        """See GitLabPort.create_branch."""
        raw = await self._http.write(
            "POST", f"/projects/{project_id}/repository/branches", {"branch": name, "ref": ref}
        )
        return Branch(raw["name"], raw["commit"]["id"])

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
        if not changes:
            raise InvalidRequestError("a commit needs at least one change")
        body: dict[str, JSON] = {
            "branch": branch,
            "commit_message": message,
            "actions": [action_for(change) for change in changes],
        }
        if start_branch is not None:
            body["start_branch"] = start_branch
        if author is not None:
            body["author_name"] = author.name
            body["author_email"] = author.email
        return commit_from(
            await self._http.write("POST", f"/projects/{project_id}/repository/commits", body)
        )

    async def list_commits(
        self, project_id: int, *, ref: str, path: RepoPath | None = None, limit: int = 50
    ) -> list[Commit]:
        """See GitLabPort.list_commits."""
        params = {"ref_name": ref}
        if path is not None and not path.is_root:
            params["path"] = str(path)
        raw = await self._http.get_pages(
            f"/projects/{project_id}/repository/commits", params, limit=limit
        )
        return [commit_from(c) for c in raw]

    async def get_commit(self, project_id: int, sha: str) -> Commit:
        """See GitLabPort.get_commit."""
        return commit_from(
            await self._http.get(f"/projects/{project_id}/repository/commits/{quote(sha, safe='')}")
        )

    async def commit_diff(self, project_id: int, sha: str) -> list[FileDiff]:
        """See GitLabPort.commit_diff."""
        raw = await self._http.get_pages(
            f"/projects/{project_id}/repository/commits/{quote(sha, safe='')}/diff", {}
        )
        return sorted((file_diff_from(d) for d in raw), key=lambda d: d.new_path)

    # ── Merge requests ──────────────────────────────────────────────────────

    async def create_merge_request(self, project_id: int, request: NewMergeRequest) -> MergeRequest:
        """See GitLabPort.create_merge_request."""
        body = {
            "source_branch": request.source_branch,
            "target_branch": request.target_branch,
            "title": request.title,
            "description": request.description,
            "labels": ",".join(request.labels),
            "remove_source_branch": request.remove_source_branch,
        }
        return merge_request_from(
            await self._http.write("POST", f"/projects/{project_id}/merge_requests", body)
        )

    async def get_merge_request(self, ref: MergeRequestRef) -> MergeRequest:
        """See GitLabPort.get_merge_request."""
        return merge_request_from(await self._http.get(_mr_path(ref)))

    async def list_merge_requests(
        self,
        project_id: int,
        *,
        state: MRState | None = MRState.OPENED,
        labels: Sequence[str] = (),
        limit: int = 100,
    ) -> list[MergeRequest]:
        """See GitLabPort.list_merge_requests."""
        params = {
            "state": "all" if state is None else str(state),
            "order_by": "created_at",
            "sort": "desc",
        }
        if labels:
            params["labels"] = ",".join(labels)
        raw = await self._http.get_pages(
            f"/projects/{project_id}/merge_requests", params, limit=limit
        )
        return [merge_request_from(m) for m in raw]

    async def merge_request_diff(self, ref: MergeRequestRef) -> list[FileDiff]:
        """See GitLabPort.merge_request_diff.

        GitLab computes an MR's stored diff in a background job, so right
        after an MR opens (or its branch moves) ``/diffs`` is empty or stale.
        For an open MR this compares target...source instead, which is
        synchronous and current. A merged or closed MR may have lost its
        source branch, so it uses the stored diff.
        """
        mr = await self._http.get(_mr_path(ref))
        if mr["state"] == MRState.OPENED:
            compare = await self._http.get(
                f"/projects/{ref.project_id}/repository/compare",
                {"from": mr["target_branch"], "to": mr["source_branch"], "straight": "false"},
            )
            raw = compare["diffs"]
        else:
            raw = await self._http.get_pages(f"{_mr_path(ref)}/diffs", {})
        return sorted((file_diff_from(d) for d in raw), key=lambda d: d.new_path)

    async def approve_merge_request(self, ref: MergeRequestRef) -> None:
        """See GitLabPort.approve_merge_request."""
        await self._http.write("POST", f"{_mr_path(ref)}/approve", {})

    async def merge_merge_request(
        self, ref: MergeRequestRef, *, sha: str | None = None
    ) -> MergeRequest:
        """See GitLabPort.merge_merge_request.

        GitLab checks mergeability in the background after an MR opens or its
        branch moves; until it finishes, a merge is refused with 405 even for a
        clean MR. This waits (bounded) for the check before merging, so
        "approve and merge" right after "open" works.

        GitLab also updates an MR's ``sha`` in the background after a push to
        its branch, so the MR may report an older head than the branch has.
        With ``sha``, the branch head itself is compared first: a different
        head means the branch moved since review, ``RevisionConflictError``
        at once (even while the MR still reports the reviewed one). A matching
        head while the MR lags is GitLab catching up: wait for it.
        """
        for attempt in range(self._merge_wait_attempts):
            current = await self._http.get(_mr_path(ref))
            waiting = current.get("detailed_merge_status") in _MERGE_CHECKING
            if sha is not None and current.get("state") == MRState.OPENED:
                branch = quote(current["source_branch"], safe="")
                head = await self._http.get(
                    f"/projects/{ref.project_id}/repository/branches/{branch}"
                )
                if head["commit"]["id"] != sha:
                    raise RevisionConflictError(
                        f"merge request {ref}: source branch is at {head['commit']['id'][:8]}, "
                        f"not the reviewed {sha[:8]}"
                    )
                waiting = waiting or current.get("sha") != sha
            if not waiting:
                break
            await self._sleep(min(self._backoff * 2**attempt, 2.0))
        body: dict[str, JSON] = {}
        if sha is not None:
            body["sha"] = sha
        return merge_request_from(
            await self._http.write("PUT", f"{_mr_path(ref)}/merge", body, merging=True)
        )

    async def close_merge_request(self, ref: MergeRequestRef) -> MergeRequest:
        """See GitLabPort.close_merge_request."""
        current = await self.get_merge_request(ref)
        if current.state is not MRState.OPENED:
            raise NotMergeableError(f"merge request {ref} is {current.state}")
        return merge_request_from(
            await self._http.write("PUT", _mr_path(ref), {"state_event": "close"})
        )

    async def comment_on_merge_request(self, ref: MergeRequestRef, body: str) -> None:
        """See GitLabPort.comment_on_merge_request: ``POST .../merge_requests/{iid}/notes``."""
        if not body.strip():
            raise InvalidRequestError("a comment needs a body")
        await self._http.write("POST", f"{_mr_path(ref)}/notes", {"body": body})


# ── GitLab's paths ───────────────────────────────────────────────────────────


def _id(project: int | str) -> str:
    return str(project) if isinstance(project, int) else quote(project.strip("/"), safe="")


def _mr_path(ref: MergeRequestRef) -> str:
    return f"/projects/{ref.project_id}/merge_requests/{ref.iid}"
