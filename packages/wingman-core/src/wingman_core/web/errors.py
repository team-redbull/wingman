"""The API error model: every error leaves as an RFC 9457 problem (ADR-0004).

::

    {
      "type": "/problems/revision-conflict",
      "title": "Revision Conflict",
      "status": 409,
      "detail": "sites/site1/... has changed since 1a2b3c4d",
      "instance": "/api/day1/clusters/ocp4-prod-a-site1",
      "code": "REVISION_CONFLICT",
      "request_id": "req_...",
      "details": {}
    }

``code`` is the stable, machine-matched member; ``title`` and ``detail`` are
for people and may change wording. ``ErrorCode`` is append-only: a shipped
code is never renamed, and never removed while a route can answer it, because
the web app matches on it. A code whose every route was removed may go with
them, recorded in the ADR that removed the routes (ADR-0004's 2026-11-24
amendment); its name is never reused.

Services raise :class:`AppError` subclasses (or let a ``GitError`` propagate,
which the handlers translate); they never raise FastAPI's ``HTTPException``.
"""

from __future__ import annotations

from collections.abc import Mapping
from enum import StrEnum
from typing import ClassVar

from wingman_core.domain.errors import (
    AlreadyExistsError,
    AmbiguousWriteError,
    GitError,
    GitUnavailableError,
    InvalidRequestError,
    NotFoundError,
    NotMergeableError,
    PermissionDeniedError,
    RevisionConflictError,
)


class ErrorCode(StrEnum):
    """Stable error identifiers. Append only: never renamed; one goes only with its last route."""

    VALIDATION_ERROR = "VALIDATION_ERROR"
    NOT_FOUND = "NOT_FOUND"
    ALREADY_EXISTS = "ALREADY_EXISTS"
    REVISION_CONFLICT = "REVISION_CONFLICT"
    NOT_MERGEABLE = "NOT_MERGEABLE"
    UNAUTHORIZED = "UNAUTHORIZED"
    FORBIDDEN = "FORBIDDEN"
    GIT_UNAVAILABLE = "GIT_UNAVAILABLE"
    GIT_PERMISSION_DENIED = "GIT_PERMISSION_DENIED"
    GIT_REJECTED = "GIT_REJECTED"
    AMBIGUOUS_WRITE = "AMBIGUOUS_WRITE"
    INTERNAL_ERROR = "INTERNAL_ERROR"
    SELF_APPROVAL = "SELF_APPROVAL"
    FEATURE_DISABLED = "FEATURE_DISABLED"
    DEPENDENCY_UNAVAILABLE = "DEPENDENCY_UNAVAILABLE"
    NODE_NOT_IN_CLUSTER = "NODE_NOT_IN_CLUSTER"
    UNINSTALL_ALREADY_RUNNING = "UNINSTALL_ALREADY_RUNNING"
    TEAM_READ_ONLY = "TEAM_READ_ONLY"
    UPGRADE_ALREADY_RUNNING = "UPGRADE_ALREADY_RUNNING"
    UPGRADE_DECISION_REFUSED = "UPGRADE_DECISION_REFUSED"
    UPGRADE_TARGETS_REFUSED = "UPGRADE_TARGETS_REFUSED"
    ADD_SERVER_ALREADY_RUNNING = "ADD_SERVER_ALREADY_RUNNING"
    SCALE_ALREADY_RUNNING = "SCALE_ALREADY_RUNNING"
    CONFIG_IN_USE = "CONFIG_IN_USE"
    CHANGES_FROZEN = "CHANGES_FROZEN"
    NETWORK_NOT_IMPORTED = "NETWORK_NOT_IMPORTED"

    @property
    def slug(self) -> str:
        """The ``type`` member's last segment, e.g. ``revision-conflict``."""
        return self.value.lower().replace("_", "-")

    @property
    def title(self) -> str:
        """The default ``title`` member, e.g. ``Revision Conflict``."""
        return self.value.replace("_", " ").title()


class AppError(Exception):
    """An error with an HTTP status and a stable code. Subclass it; don't raise it bare."""

    status: ClassVar[int] = 500
    code: ClassVar[ErrorCode] = ErrorCode.INTERNAL_ERROR

    def __init__(self, detail: str, *, details: Mapping[str, object] | None = None) -> None:
        """``detail`` is shown to people; ``details`` is structured data for clients."""
        super().__init__(detail)
        self.detail = detail
        self.details: Mapping[str, object] = details or {}


class ValidationFailed(AppError):
    """The request is well-formed but its content is not acceptable."""

    status = 422
    code = ErrorCode.VALIDATION_ERROR


class NotFound(AppError):
    """The resource does not exist."""

    status = 404
    code = ErrorCode.NOT_FOUND


class AlreadyExists(AppError):
    """The resource exists already."""

    status = 409
    code = ErrorCode.ALREADY_EXISTS


class RevisionConflict(AppError):
    """The resource changed since the caller read it; re-read and decide again."""

    status = 409
    code = ErrorCode.REVISION_CONFLICT


class NotMergeable(AppError):
    """The merge request cannot be merged now."""

    status = 409
    code = ErrorCode.NOT_MERGEABLE


class Unauthorized(AppError):
    """No valid login."""

    status = 401
    code = ErrorCode.UNAUTHORIZED


class Forbidden(AppError):
    """Logged in, but the role does not allow this."""

    status = 403
    code = ErrorCode.FORBIDDEN


class GitUnavailable(AppError):
    """GitLab could not be reached; nothing was changed."""

    status = 503
    code = ErrorCode.GIT_UNAVAILABLE


class GitPermissionDenied(AppError):
    """GitLab refused Wingman's own token: a deployment problem, not the user's."""

    status = 502
    code = ErrorCode.GIT_PERMISSION_DENIED


class GitRejected(AppError):
    """GitLab rejected the request as malformed."""

    status = 502
    code = ErrorCode.GIT_REJECTED


class AmbiguousWrite(AppError):
    """A change was sent to GitLab but its outcome is unknown; check before retrying."""

    status = 504
    code = ErrorCode.AMBIGUOUS_WRITE


class SelfApproval(AppError):
    """Nobody approves a change they requested."""

    status = 403
    code = ErrorCode.SELF_APPROVAL


class FeatureDisabled(AppError):
    """The feature is switched off in this deployment's settings."""

    status = 501
    code = ErrorCode.FEATURE_DISABLED


class DependencyUnavailable(AppError):
    """A system other than GitLab (a hub API, OpenShift OAuth, another service) failed."""

    status = 502
    code = ErrorCode.DEPENDENCY_UNAVAILABLE


class NodeNotInCluster(AppError):
    """server-scan does not place the server in the cluster the request names."""

    status = 409
    code = ErrorCode.NODE_NOT_IN_CLUSTER


class UninstallAlreadyRunning(AppError):
    """The orchestrator already runs an uninstall of this server."""

    status = 409
    code = ErrorCode.UNINSTALL_ALREADY_RUNNING


class TeamReadOnly(AppError):
    """A day2 team has not given Wingman's GitLab account write access to its project."""

    status = 403
    code = ErrorCode.TEAM_READ_ONLY


class UpgradeAlreadyRunning(AppError):
    """The cluster already has an open upgrade-cluster run (ADR-0055)."""

    status = 409
    code = ErrorCode.UPGRADE_ALREADY_RUNNING


class UpgradeDecisionRefused(AppError):
    """The upgrade run was not waiting for that decision; the detail is the run's own words."""

    status = 409
    code = ErrorCode.UPGRADE_DECISION_REFUSED


class UpgradeTargetsRefused(AppError):
    """The upgrade workflow cannot use the cluster's file or its upgrade rules."""

    status = 409
    code = ErrorCode.UPGRADE_TARGETS_REFUSED


class AddServerAlreadyRunning(AppError):
    """The orchestrator already adds that named server, or every slot of the pool is busy."""

    status = 409
    code = ErrorCode.ADD_SERVER_ALREADY_RUNNING


class ScaleAlreadyRunning(AppError):
    """The orchestrator runs update-nodepool, or upgrade-cluster, on the cluster (ADR-0062)."""

    status = 409
    code = ErrorCode.SCALE_ALREADY_RUNNING


class ConfigInUse(AppError):
    """A config file nothing used when listed is named by something now: not deleted (ADR-0077)."""

    status = 409
    code = ErrorCode.CONFIG_IN_USE


class ChangesFrozen(AppError):
    """A write in an active change freeze's scope (ADR-0079); ``details`` name it, why, until."""

    status = 423
    code = ErrorCode.CHANGES_FROZEN


class NetworkNotImported(AppError):
    """Another network this install imports has no copy held yet (ADR-0081): retry shortly."""

    status = 503
    code = ErrorCode.NETWORK_NOT_IMPORTED


_GIT_ERRORS: tuple[tuple[type[GitError], type[AppError]], ...] = (
    (NotFoundError, NotFound),
    (AlreadyExistsError, AlreadyExists),
    (RevisionConflictError, RevisionConflict),
    (NotMergeableError, NotMergeable),
    (PermissionDeniedError, GitPermissionDenied),
    (InvalidRequestError, GitRejected),
    (GitUnavailableError, GitUnavailable),
    (AmbiguousWriteError, AmbiguousWrite),
)


def from_git_error(error: GitError) -> AppError:
    """The AppError a GitError becomes when it reaches the HTTP boundary."""
    for git_type, app_type in _GIT_ERRORS:
        if isinstance(error, git_type):
            return app_type(str(error))
    return AppError(str(error))
