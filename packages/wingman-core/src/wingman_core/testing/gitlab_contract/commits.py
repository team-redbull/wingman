"""The GitLabPort contract: commits, branches and their history."""

from __future__ import annotations

import pytest

from wingman_core.domain.errors import AlreadyExistsError, NotFoundError, RevisionConflictError
from wingman_core.domain.git import CommitAuthor, FileChange
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.testing.gitlab_contract.support import FILES, NewProject, _p


class CommitsContract:
    """Commits, branches and their history.

    Part of ``GitLabContract`` (``suite.py``); not collected itself.
    """

    async def test_create_of_existing_file_is_already_exists(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        with pytest.raises(AlreadyExistsError):
            await gitlab.commit(
                project.id,
                branch="main",
                message="dup",
                changes=[FileChange.create(_p("README.md"), "x")],
            )

    async def test_update_of_missing_file_is_not_found(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        with pytest.raises(NotFoundError):
            await gitlab.commit(
                project.id,
                branch="main",
                message="update",
                changes=[FileChange.update(_p("missing.yaml"), "x", last_commit_id=None)],
            )

    async def test_update_with_current_last_commit_id_succeeds(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        file = await gitlab.read_file(project.id, _p("README.md"), "main")
        await gitlab.commit(
            project.id,
            branch="main",
            message="edit",
            changes=[
                FileChange.update(file.path, "# edited\n", last_commit_id=file.last_commit_id)
            ],
        )
        assert (await gitlab.read_file(project.id, file.path, "main")).content == "# edited\n"

    async def test_update_with_stale_last_commit_id_is_revision_conflict(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        stale = await gitlab.read_file(project.id, _p("README.md"), "main")
        await gitlab.commit(
            project.id,
            branch="main",
            message="someone else",
            changes=[
                FileChange.update(stale.path, "# theirs\n", last_commit_id=stale.last_commit_id)
            ],
        )
        with pytest.raises(RevisionConflictError):
            await gitlab.commit(
                project.id,
                branch="main",
                message="mine",
                changes=[
                    FileChange.update(stale.path, "# mine\n", last_commit_id=stale.last_commit_id)
                ],
            )
        assert (await gitlab.read_file(project.id, stale.path, "main")).content == "# theirs\n"

    async def test_commit_is_atomic(self, gitlab: GitLabPort, new_project: NewProject) -> None:
        project = await new_project(FILES)
        with pytest.raises(AlreadyExistsError):
            await gitlab.commit(
                project.id,
                branch="main",
                message="half",
                changes=[
                    FileChange.create(_p("new.yaml"), "x"),
                    FileChange.create(_p("README.md"), "x"),
                ],
            )
        with pytest.raises(NotFoundError):
            await gitlab.read_file(project.id, _p("new.yaml"), "main")

    async def test_commit_with_start_branch_creates_the_branch(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await gitlab.commit(
            project.id,
            branch="feature",
            start_branch="main",
            message="add",
            changes=[FileChange.create(_p("added.yaml"), "c: 3\n")],
        )
        assert (await gitlab.read_file(project.id, _p("added.yaml"), "feature")).content == "c: 3\n"
        with pytest.raises(NotFoundError):
            await gitlab.read_file(project.id, _p("added.yaml"), "main")
        assert "feature" in [b.name for b in await gitlab.list_branches(project.id)]

    async def test_commit_author_is_recorded_in_history(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        author = CommitAuthor("Jane Doe", "jane.doe@example.invalid")
        made = await gitlab.commit(
            project.id,
            branch="feature",
            start_branch="main",
            message="authored",
            changes=[FileChange.create(_p("authored.yaml"), "d: 4\n")],
            author=author,
        )
        assert (made.author_name, made.author_email) == (author.name, author.email)
        listed = await gitlab.get_commit(project.id, made.id)
        assert (listed.author_name, listed.author_email) == (author.name, author.email)

    async def test_commit_to_missing_branch_is_not_found(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        with pytest.raises(NotFoundError):
            await gitlab.commit(
                project.id,
                branch="ghost",
                message="x",
                changes=[FileChange.create(_p("x.yaml"), "x")],
            )

    async def test_delete_and_move(self, gitlab: GitLabPort, new_project: NewProject) -> None:
        project = await new_project(FILES)
        await gitlab.commit(
            project.id,
            branch="main",
            message="reshape",
            changes=[
                FileChange.delete(_p("README.md")),
                FileChange.move(_p("sites/site1/values.yaml"), _p("sites/site2/values.yaml")),
            ],
        )
        with pytest.raises(NotFoundError):
            await gitlab.read_file(project.id, _p("README.md"), "main")
        moved = await gitlab.read_file(project.id, _p("sites/site2/values.yaml"), "main")
        assert moved.content == "a: 1\n"

    async def test_create_existing_branch_is_already_exists(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await gitlab.create_branch(project.id, "dup", "main")
        with pytest.raises(AlreadyExistsError):
            await gitlab.create_branch(project.id, "dup", "main")

    async def test_list_commits_is_newest_first_and_filters_by_path(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        await gitlab.commit(
            project.id,
            branch="main",
            message="touch site1",
            changes=[
                FileChange.update(_p("sites/site1/values.yaml"), "a: 2\n", last_commit_id=None)
            ],
        )
        await gitlab.commit(
            project.id,
            branch="main",
            message="touch readme",
            changes=[FileChange.update(_p("README.md"), "# 2\n", last_commit_id=None)],
        )
        titles = [c.title for c in await gitlab.list_commits(project.id, ref="main")]
        assert titles[:2] == ["touch readme", "touch site1"]
        site1 = await gitlab.list_commits(project.id, ref="main", path=_p("sites/site1"))
        assert "touch readme" not in [c.title for c in site1]
        assert site1[0].title == "touch site1"

    async def test_commit_diff_describes_the_change(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        commit = await gitlab.commit(
            project.id,
            branch="main",
            message="edit",
            changes=[FileChange.update(_p("README.md"), "# changed\n", last_commit_id=None)],
        )
        assert (await gitlab.get_commit(project.id, commit.id)).title == "edit"
        [diff] = await gitlab.commit_diff(project.id, commit.id)
        assert str(diff.new_path) == "README.md"
        assert "+# changed" in diff.diff
        assert not diff.new_file
