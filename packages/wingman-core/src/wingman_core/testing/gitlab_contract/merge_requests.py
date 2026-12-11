"""The GitLabPort contract: merge requests."""

from __future__ import annotations

import pytest

from wingman_core.domain.errors import (
    AlreadyExistsError,
    InvalidRequestError,
    NotFoundError,
    NotMergeableError,
    RevisionConflictError,
)
from wingman_core.domain.git import FileChange
from wingman_core.domain.merge_request import MergeRequestRef, MRState, NewMergeRequest
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.testing.gitlab_contract.support import FILES, NewProject, _branch_with_change, _p


class MergeRequestsContract:
    """Merge requests.

    Part of ``GitLabContract`` (``suite.py``); not collected itself.
    """

    async def test_merge_request_iids_are_per_project(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        first, second = await new_project(FILES), await new_project(FILES)
        refs = []
        for project in (first, second):
            await _branch_with_change(gitlab, project, "b1", "README.md", "# b1\n")
            mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "one"))
            refs.append(mr.ref)
        assert refs[0].iid == refs[1].iid
        assert refs[0] != refs[1]

    async def test_second_open_mr_for_a_branch_is_already_exists(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# b1\n")
        await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "first"))
        with pytest.raises(AlreadyExistsError):
            await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "second"))

    async def test_list_merge_requests_filters_by_state_and_labels(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        for branch, labels in (
            ("b1", ("wingman", "day1")),
            ("b2", ("wingman",)),
            ("b3", ("other",)),
        ):
            await _branch_with_change(gitlab, project, branch, "README.md", f"# {branch}\n")
            await gitlab.create_merge_request(
                project.id, NewMergeRequest(branch, "main", branch, labels=labels)
            )
        wingman = await gitlab.list_merge_requests(project.id, labels=("wingman",))
        assert sorted(mr.source_branch for mr in wingman) == ["b1", "b2"]
        day1 = await gitlab.list_merge_requests(project.id, labels=("wingman", "day1"))
        assert [mr.source_branch for mr in day1] == ["b1"]
        await gitlab.close_merge_request(day1[0].ref)
        opened = await gitlab.list_merge_requests(project.id, labels=("wingman",))
        assert [mr.source_branch for mr in opened] == ["b2"]
        closed = await gitlab.list_merge_requests(project.id, state=MRState.CLOSED)
        assert [mr.source_branch for mr in closed] == ["b1"]

    async def test_merge_request_diff_lists_changed_files(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "sites/site1/values.yaml", "a: 9\n")
        mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "diff"))
        [diff] = await gitlab.merge_request_diff(mr.ref)
        assert str(diff.new_path) == "sites/site1/values.yaml"
        assert "+a: 9" in diff.diff

    async def test_merged_mr_keeps_its_diff(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        # GitLab removes the source branch in a background job after the
        # merge, so the diff must not depend on the branch still existing.
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# kept\n")
        mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "keep"))
        await gitlab.merge_merge_request(mr.ref)
        [diff] = await gitlab.merge_request_diff(mr.ref)
        assert "+# kept" in diff.diff

    async def test_approve_then_merge_changes_the_target_branch(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# merged\n")
        mr = await gitlab.create_merge_request(
            project.id, NewMergeRequest("b1", "main", "merge me")
        )
        await gitlab.approve_merge_request(mr.ref)
        merged = await gitlab.merge_merge_request(mr.ref)
        assert merged.state is MRState.MERGED
        assert merged.merged_at is not None
        assert (await gitlab.read_file(project.id, _p("README.md"), "main")).content == "# merged\n"
        assert (await gitlab.get_merge_request(mr.ref)).state is MRState.MERGED

    async def test_after_a_merge_a_file_history_starts_with_the_branch_commit(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        """``git log -- <path>`` skips a merge whose path matches a parent's.

        So the history holds no merge commit, and the file's ``last_commit_id``
        names the commit that changed it; the fake once listed the merge commit
        first. The order is not checked: on a fast GitLab two commits made in
        the same second come back in either order (git sorts by commit date).
        """
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# merged\n")
        change = (await gitlab.list_commits(project.id, ref="b1", path=_p("README.md")))[0]
        mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "merge"))
        await gitlab.approve_merge_request(mr.ref)
        await gitlab.merge_merge_request(mr.ref)
        history = await gitlab.list_commits(project.id, ref="main", path=_p("README.md"))
        file = await gitlab.read_file(project.id, _p("README.md"), "main")
        assert file.last_commit_id == change.id
        assert change.id in {c.id for c in history}
        assert all(len(c.parent_ids) < 2 for c in history)

    async def test_merge_with_stale_sha_is_revision_conflict(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# one\n")
        mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "moving"))
        reviewed_sha = (await gitlab.get_merge_request(mr.ref)).sha
        await gitlab.commit(
            project.id,
            branch="b1",
            message="pushed after review",
            changes=[FileChange.update(_p("README.md"), "# two\n", last_commit_id=None)],
        )
        with pytest.raises(RevisionConflictError):
            await gitlab.merge_merge_request(mr.ref, sha=reviewed_sha)
        assert (
            await gitlab.read_file(project.id, _p("README.md"), "main")
        ).content == "# fixture\n"

    async def test_merge_of_the_new_head_right_after_a_push_succeeds(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        # GitLab updates an MR's sha in the background after a push; a merge naming the
        # branch's real head must still go through (CI and workflows push to MR branches).
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# one\n")
        mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "pushed"))
        pushed = await gitlab.commit(
            project.id,
            branch="b1",
            message="bot push [skip ci]",
            changes=[FileChange.update(_p("README.md"), "# two\n", last_commit_id=None)],
        )
        merged = await gitlab.merge_merge_request(mr.ref, sha=pushed.id)
        assert merged.state is MRState.MERGED
        assert (await gitlab.read_file(project.id, _p("README.md"), "main")).content == "# two\n"

    async def test_merge_with_conflicts_is_not_mergeable(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# branch\n")
        mr = await gitlab.create_merge_request(
            project.id, NewMergeRequest("b1", "main", "conflict")
        )
        await gitlab.commit(
            project.id,
            branch="main",
            message="main moved",
            changes=[FileChange.update(_p("README.md"), "# main\n", last_commit_id=None)],
        )
        with pytest.raises(NotMergeableError):
            await gitlab.merge_merge_request(mr.ref)

    async def test_closed_mr_cannot_be_merged(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# x\n")
        mr = await gitlab.create_merge_request(
            project.id, NewMergeRequest("b1", "main", "close me")
        )
        closed = await gitlab.close_merge_request(mr.ref)
        assert closed.state is MRState.CLOSED
        with pytest.raises(NotMergeableError):
            await gitlab.merge_merge_request(mr.ref)

    async def test_missing_merge_request_is_not_found(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        with pytest.raises(NotFoundError):
            await gitlab.get_merge_request(MergeRequestRef(project.id, 9999))

    async def test_a_merge_request_takes_comments_open_and_closed(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        # A rollout comments on a superseded MR and closes it (ADR-0044), in either order.
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# old\n")
        mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "old"))
        await gitlab.comment_on_merge_request(mr.ref, "Superseded by !2.")
        await gitlab.close_merge_request(mr.ref)
        await gitlab.comment_on_merge_request(mr.ref, "Closed: superseded.")
        assert (await gitlab.get_merge_request(mr.ref)).state is MRState.CLOSED

    async def test_a_comment_on_a_missing_merge_request_is_not_found(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        with pytest.raises(NotFoundError):
            await gitlab.comment_on_merge_request(MergeRequestRef(project.id, 9999), "hello")

    async def test_a_blank_comment_is_refused(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await _branch_with_change(gitlab, project, "b1", "README.md", "# x\n")
        mr = await gitlab.create_merge_request(project.id, NewMergeRequest("b1", "main", "blank"))
        with pytest.raises(InvalidRequestError):
            await gitlab.comment_on_merge_request(mr.ref, "  \n")
