"""The GitLabPort contract: an account's access to a project (ADR-0043)."""

from __future__ import annotations

import pytest

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import AccessLevel
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.testing.gitlab_contract.support import FILES, NewMember, NewProject, Share


class AccessContract:
    """An account's access to a project (ADR-0043).

    Part of ``GitLabContract`` (``suite.py``); not collected itself.
    """

    async def test_the_account_can_write_to_a_project_it_created(
        self, gitlab: GitLabPort, new_project: NewProject
    ) -> None:
        project = await new_project(FILES)
        assert await gitlab.access_level(project.id) >= AccessLevel.DEVELOPER

    @pytest.mark.parametrize("level", [AccessLevel.REPORTER, AccessLevel.DEVELOPER])
    async def test_a_project_member_reads_its_own_role(
        self, new_project: NewProject, new_member: NewMember, level: AccessLevel
    ) -> None:
        project = await new_project(FILES)
        member = await new_member(project, project_level=level)
        assert await member.access_level(project.id) is level

    async def test_membership_of_the_projects_group_counts(
        self, new_project: NewProject, new_member: NewMember
    ) -> None:
        project = await new_project(FILES)
        member = await new_member(project, group_level=AccessLevel.DEVELOPER)
        assert await member.access_level(project.id) is AccessLevel.DEVELOPER

    async def test_the_higher_of_project_and_group_membership_counts(
        self, new_project: NewProject, new_member: NewMember
    ) -> None:
        project = await new_project(FILES)
        member = await new_member(
            project, project_level=AccessLevel.DEVELOPER, group_level=AccessLevel.REPORTER
        )
        assert await member.access_level(project.id) is AccessLevel.DEVELOPER

    @pytest.mark.parametrize(
        ("share", "level"),
        [
            (Share(AccessLevel.DEVELOPER, AccessLevel.MAINTAINER), AccessLevel.DEVELOPER),
            (Share(AccessLevel.MAINTAINER, AccessLevel.REPORTER), AccessLevel.REPORTER),
            (
                Share(AccessLevel.MAINTAINER, AccessLevel.DEVELOPER, inherited=True),
                AccessLevel.DEVELOPER,
            ),
        ],
    )
    async def test_a_group_share_gives_the_lower_of_its_role_and_the_role_in_the_group(
        self, new_project: NewProject, new_member: NewMember, share: Share, level: AccessLevel
    ) -> None:
        # GitLab's permissions leave a share out (both null); the access is GitLab's own.
        project = await new_project(FILES)
        member = await new_member(project, share=share)
        assert await member.access_level(project.id) is level

    async def test_the_highest_of_membership_and_shares_counts(
        self, new_project: NewProject, new_member: NewMember
    ) -> None:
        project = await new_project(FILES)
        through_share = await new_member(
            project,
            project_level=AccessLevel.REPORTER,
            share=Share(AccessLevel.DEVELOPER, AccessLevel.DEVELOPER),
        )
        assert await through_share.access_level(project.id) is AccessLevel.DEVELOPER
        through_membership = await new_member(
            project,
            project_level=AccessLevel.MAINTAINER,
            share=Share(AccessLevel.DEVELOPER, AccessLevel.OWNER),
        )
        assert await through_membership.access_level(project.id) is AccessLevel.MAINTAINER

    async def test_a_private_project_the_account_has_no_access_to_is_not_found(
        self, new_project: NewProject, new_member: NewMember
    ) -> None:
        # GitLab answers 404, not 403 or empty permissions, so as not to reveal the project.
        project = await new_project(FILES)
        outsider = await new_member(project)
        with pytest.raises(NotFoundError):
            await outsider.access_level(project.id)
