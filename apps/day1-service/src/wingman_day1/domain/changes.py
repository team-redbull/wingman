"""The changes day1 asks for: a cluster modified or deleted; a spec or a policy created or changed.

They say *what* should change, not how: a :class:`ClusterChange` becomes one
commit on a new branch plus a merge request (ADR-0017). A new cluster is not
one: a create starts the platform's provision-cluster workflow, which opens
its own merge request (ADR-0042).
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from wingman_core.domain.merge_request import MergeRequest
from wingman_core.domain.users import User
from wingman_day1.domain.paths import ClusterRef


class ClusterAction(StrEnum):
    """What happens to an existing cluster file; the values are the MR label and footer action."""

    MODIFY = "modify"
    DELETE = "delete"
    SYNC = "sync"
    """Set the file's drifted locked values to its flavor's (ADR-0037); a modify by content."""
    IMPORT = "import"
    """Write the flavor link into an existing file's header, nothing else (ADR-0037, ADR-0044)."""


class SpecAction(StrEnum):
    """What happens to a spec file; the values are the MR label and footer action."""

    CREATE = "create"
    UPDATE = "update"
    DELETE = "delete"


class PolicyAction(StrEnum):
    """What happens to a policy file (ADR-0076); the values are the MR label and footer action."""

    CREATE = "create"
    UPDATE = "update"
    DELETE = "delete"


@dataclass(frozen=True, slots=True)
class ClusterChange:
    """One existing cluster file to replace or remove, on behalf of a user.

    ``last_commit_id`` is the commit the caller read the file at; the change
    fails with a revision conflict if the file moved since (ADR-0006).
    """

    action: ClusterAction
    cluster: ClusterRef
    requested_by: User
    summary: str
    """The human part of the MR description."""
    content: str | None = None
    last_commit_id: str | None = None
    spec_name: str | None = None
    spec_version: str | None = None
    title_extra: str | None = None
    """A modify's words after the cluster's name in the MR title, for people (ADR-0007)."""

    def __post_init__(self) -> None:
        """Reject combinations that cannot be applied."""
        if (self.action is ClusterAction.DELETE) != (self.content is None):
            raise ValueError("a delete carries no content; every other change needs content")
        if not self.last_commit_id:
            raise ValueError(f"a {self.action} needs the last_commit_id it was read at")
        if self.action is ClusterAction.IMPORT and not (self.spec_name and self.spec_version):
            raise ValueError("an import names the flavor and version it links the file to")


@dataclass(frozen=True, slots=True)
class SpecChange:
    """One spec file to create, replace or remove, on behalf of a user."""

    action: SpecAction
    name: str
    version: str
    requested_by: User
    summary: str
    content: str | None = None
    last_commit_id: str | None = None

    def __post_init__(self) -> None:
        """Reject combinations that cannot be applied."""
        if (self.action is SpecAction.DELETE) != (self.content is None):
            raise ValueError("a delete carries no content; a create or update needs content")
        if self.action is not SpecAction.CREATE and not self.last_commit_id:
            raise ValueError(f"a {self.action} needs the last_commit_id it was read at")


@dataclass(frozen=True, slots=True)
class PolicyChange:
    """One ``policies/<name>.yaml`` to create, replace or remove, on behalf of a user."""

    action: PolicyAction
    name: str
    requested_by: User
    summary: str
    content: str | None = None
    last_commit_id: str | None = None

    def __post_init__(self) -> None:
        """Reject combinations that cannot be applied."""
        if (self.action is PolicyAction.DELETE) != (self.content is None):
            raise ValueError("a delete carries no content; a create or update needs content")
        if self.action is not PolicyAction.CREATE and not self.last_commit_id:
            raise ValueError(f"a {self.action} needs the last_commit_id it was read at")


@dataclass(frozen=True, slots=True)
class ProvisionResult:
    """What a change produced. Today always a merge request awaiting approval."""

    merge_request: MergeRequest
