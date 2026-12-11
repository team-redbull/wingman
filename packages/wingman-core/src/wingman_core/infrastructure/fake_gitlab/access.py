"""Who belongs where in the fake GitLab, and so each account's access (ADR-0043).

GitLab's rule, as far as Wingman depends on it: an account's access to a
project is the highest of its project membership, its role in the
project's group or a group above it (inherited), and each group share,
capped by what the share grants.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from wingman_core.domain.git import AccessLevel, Project


@dataclass(slots=True)
class Memberships:
    """Project and group memberships, and the groups each project is shared with."""

    projects: dict[tuple[int, str], AccessLevel] = field(default_factory=dict)
    """Project membership: (project id, username) to role."""
    groups: dict[tuple[str, str], AccessLevel] = field(default_factory=dict)
    """Group membership: (group path, username) to role; inherited by every project below."""
    shares: dict[int, dict[str, AccessLevel]] = field(default_factory=dict)
    """Project shares: project id to {group path: the most the share grants}."""

    def set_project_role(self, project_id: int, username: str, level: AccessLevel) -> None:
        """Make ``username`` a member of the project at ``level``; ``NONE`` removes it."""
        key = (project_id, username)
        if level is AccessLevel.NONE:
            self.projects.pop(key, None)
        else:
            self.projects[key] = level

    def share(self, project_id: int, group: str, level: AccessLevel) -> None:
        """Share the project with ``group`` at most at ``level``; ``NONE`` removes the share."""
        shares = self.shares.setdefault(project_id, {})
        if level is AccessLevel.NONE:
            shares.pop(group.strip("/"), None)
        else:
            shares[group.strip("/")] = level

    def level(self, project: Project, username: str) -> AccessLevel:
        """``username``'s access to ``project``: membership, groups and shares together."""
        namespace = project.path_with_namespace.rpartition("/")[0]
        shares = self.shares.get(project.id, {})
        return max(
            self.projects.get((project.id, username), AccessLevel.NONE),
            self.group_role(namespace, username),
            *(min(cap, self.group_role(group, username)) for group, cap in shares.items()),
        )

    def group_role(self, group: str, username: str) -> AccessLevel:
        """``username``'s role in ``group``: the highest of it and every group above it."""
        parts = group.split("/") if group else []
        return max(
            (
                self.groups.get(("/".join(parts[: i + 1]), username), AccessLevel.NONE)
                for i in range(len(parts))
            ),
            default=AccessLevel.NONE,
        )
