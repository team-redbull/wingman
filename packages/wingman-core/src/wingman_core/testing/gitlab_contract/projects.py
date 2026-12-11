"""The GitLabPort contract: projects, by id and by path."""

from __future__ import annotations

import pytest

from wingman_core.domain.errors import NotFoundError
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.testing.gitlab_contract.support import FILES, NewProject, RenameProject


class ProjectsContract:
    """Projects, by id and by path.

    Part of ``GitLabContract`` (``suite.py``); not collected itself.
    """

    async def test_get_project_by_id_and_by_path(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        assert (
            await gitlab.get_project(project.id)
        ).path_with_namespace == project.path_with_namespace
        assert (await gitlab.get_project(project.path_with_namespace)).id == project.id
        with pytest.raises(NotFoundError):
            await gitlab.get_project(f"{project.path_with_namespace}-missing")

    async def test_a_renamed_project_is_found_by_its_old_path(
        self, gitlab: GitLabPort, new_project: NewProject, rename_project: RenameProject
    ) -> None:
        project = await new_project(FILES)
        old = project.path_with_namespace
        await rename_project(project, f"{old.rsplit('/', 1)[-1]}-renamed")
        found = await gitlab.get_project(old)
        assert (found.id, found.path_with_namespace) == (project.id, f"{old}-renamed")
        assert found.web_url.endswith(f"/{old}-renamed")
