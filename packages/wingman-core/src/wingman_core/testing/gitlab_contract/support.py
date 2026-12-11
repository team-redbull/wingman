"""What the contract's areas share: the fixtures' types, the seed files, two helpers."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from typing import Protocol

from wingman_core.domain.git import AccessLevel, FileChange, Project, RepoPath
from wingman_core.ports.gitlab import GitLabPort

NewProject = Callable[[Mapping[str, str]], Awaitable[Project]]
RenameProject = Callable[[Project, str], Awaitable[None]]


@dataclass(frozen=True, slots=True)
class Share:
    """``project`` shared with a fresh group at ``level``; the account a member there at ``role``.

    With ``inherited``, the project is shared with a subgroup of the group the
    account is a member of, so the account's role there is inherited.
    """

    level: AccessLevel
    role: AccessLevel
    inherited: bool = False


class NewMember(Protocol):
    """Make a fresh account a member of ``project`` (its group, a group it is shared with)."""

    def __call__(
        self,
        project: Project,
        *,
        project_level: AccessLevel | None = None,
        group_level: AccessLevel | None = None,
        share: Share | None = None,
    ) -> Awaitable[GitLabPort]:
        """The port acting as the new member."""
        ...


FILES = {
    "README.md": "# fixture\n",
    "sites/site1/values.yaml": "a: 1\n",
    "sites/site1/mces/mce-a/values.yaml": "b: 2\n",
}


def _p(path: str) -> RepoPath:
    return RepoPath(path)


async def _branch_with_change(
    gitlab: GitLabPort, project: Project, branch: str, path: str, content: str
) -> None:
    await gitlab.commit(
        project.id,
        branch=branch,
        start_branch="main",
        message=f"change {path}",
        changes=[FileChange.update(_p(path), content, last_commit_id=None)],
    )
