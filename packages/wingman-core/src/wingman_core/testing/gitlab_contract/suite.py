"""The GitLabPort contract: behaviour every implementation must have (ADR-0005).

Subclass :class:`GitLabContract` in a test module and provide its fixtures:

- ``gitlab``: the GitLabPort under test;
- ``new_project``: an async factory ``(files) -> Project`` that creates a
  fresh private project whose default branch ``main`` holds ``files``;
- ``rename_project``: an async ``(project, name) -> None`` that gives the
  project a new last path segment, as a GitLab rename does;
- ``new_member``: an async ``(project, *, project_level=None,
  group_level=None, share=None) -> GitLabPort`` that makes a fresh account a
  member of the project and/or of the project's group at those levels (group
  first, as GitLab refuses a project role below an inherited one), and/or
  shares the project with a fresh group the account is a member of
  (``support.Share``; not a group above the project), and returns the
  port acting as that account once it can see the project (GitLab grants
  that in a background job, seconds after the membership). With no level,
  the account is a member of nothing, and its port is returned at once.

The suite runs against the in-memory fake on every test run and against a
real GitLab when one is configured. A failure on the real one means the fake
has drifted from GitLab: fix the fake (and this suite) first.
"""

from __future__ import annotations

from wingman_core.testing.gitlab_contract.access import AccessContract
from wingman_core.testing.gitlab_contract.commits import CommitsContract
from wingman_core.testing.gitlab_contract.files import FilesContract
from wingman_core.testing.gitlab_contract.merge_requests import MergeRequestsContract
from wingman_core.testing.gitlab_contract.projects import ProjectsContract
from wingman_core.testing.gitlab_contract.snapshots import SnapshotsContract


class GitLabContract(
    FilesContract,
    CommitsContract,
    MergeRequestsContract,
    ProjectsContract,
    SnapshotsContract,
    AccessContract,
):
    """Behaviour tests for any GitLabPort. Not collected itself; subclass it."""
