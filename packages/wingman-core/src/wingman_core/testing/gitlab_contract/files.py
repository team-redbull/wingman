"""The GitLabPort contract: reading files and trees."""

from __future__ import annotations

import pytest

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import EntryKind
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.testing.gitlab_contract.support import FILES, NewProject, _p


class FilesContract:
    """Reading files and trees.

    Part of ``GitLabContract`` (``suite.py``); not collected itself.
    """

    async def test_read_file_returns_content_and_last_commit(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        file = await gitlab.read_file(project.id, _p("sites/site1/values.yaml"), "main")
        assert file.content == "a: 1\n"
        assert len(file.last_commit_id) == 40

    async def test_read_missing_file_is_not_found(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        with pytest.raises(NotFoundError):
            await gitlab.read_file(project.id, _p("nope.yaml"), "main")

    async def test_list_tree_lists_direct_children_sorted(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        entries = await gitlab.list_tree(project.id, _p("sites/site1"), "main")
        assert [(str(e.path), e.kind) for e in entries] == [
            ("sites/site1/mces", EntryKind.DIRECTORY),
            ("sites/site1/values.yaml", EntryKind.FILE),
        ]

    async def test_list_tree_recursive_includes_nested_entries(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        entries = await gitlab.list_tree(project.id, _p("sites"), "main", recursive=True)
        assert [str(e.path) for e in entries] == [
            "sites/site1",
            "sites/site1/mces",
            "sites/site1/mces/mce-a",
            "sites/site1/mces/mce-a/values.yaml",
            "sites/site1/values.yaml",
        ]

    async def test_list_tree_of_missing_directory_is_not_found(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        with pytest.raises(NotFoundError):
            await gitlab.list_tree(project.id, _p("sites/site9"), "main")
