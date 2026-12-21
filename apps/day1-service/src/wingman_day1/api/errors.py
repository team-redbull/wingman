"""Day1 domain errors as RFC 9457 problems (ADR-0004).

The core handlers already cover Git errors, self-approval and unmanaged MRs;
this maps day1's own. ``details.problems`` lists every rule a request broke,
so the form can show them all at once.
"""

from __future__ import annotations

from typing import Final

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from wingman_core.domain.errors import InvalidRepoPathError
from wingman_core.web.errors import (
    AddServerAlreadyRunning,
    AlreadyExists,
    AmbiguousWrite,
    AppError,
    ConfigInUse,
    DependencyUnavailable,
    FeatureDisabled,
    Forbidden,
    NetworkNotImported,
    NodeNotInCluster,
    NotFound,
    RevisionConflict,
    ScaleAlreadyRunning,
    Unauthorized,
    UninstallAlreadyRunning,
    UpgradeAlreadyRunning,
    UpgradeDecisionRefused,
    UpgradeTargetsRefused,
    ValidationFailed,
)
from wingman_core.web.exception_handlers import app_error_response, register_domain_errors
from wingman_day1.domain.errors import (
    AddServerAlreadyRunningError,
    AlreadyInUseError,
    AmbiguousDecisionError,
    AmbiguousNameError,
    AmbiguousStartError,
    ConfigInUseError,
    Day1Error,
    Day2UnavailableError,
    HubDeniedError,
    HubNotConfiguredError,
    HubObjectNotFoundError,
    HubUnavailableError,
    IdentityError,
    IdentityUnavailableError,
    InvalidInputError,
    LoginRefusedError,
    NetworkNotImportedError,
    NodeNotInClusterError,
    PlacementChangedError,
    ReadOnlyNetworkError,
    ResourceNotFoundError,
    ScaleAlreadyRunningError,
    SegmentsManagerUnavailableError,
    ServerNotFoundError,
    ServerScanNotConfiguredError,
    ServerScanUnavailableError,
    StaleError,
    UninstallAlreadyRunningError,
    UpgradeAlreadyRunningError,
    UpgradeDecisionRefusedError,
    UpgradeTargetsRefusedError,
    WorkflowsNotConfiguredError,
    WorkflowsUnavailableError,
)

_MAPPING: Final[tuple[tuple[type[Day1Error], type[AppError]], ...]] = (
    (ConfigInUseError, ConfigInUse),  # before InvalidInputError: it carries problems too
    (InvalidInputError, ValidationFailed),
    (ResourceNotFoundError, NotFound),
    (AlreadyInUseError, AlreadyExists),
    (AmbiguousNameError, ValidationFailed),
    (StaleError, RevisionConflict),
    (HubNotConfiguredError, ValidationFailed),
    (HubObjectNotFoundError, NotFound),
    (HubDeniedError, DependencyUnavailable),
    (HubUnavailableError, DependencyUnavailable),
    (IdentityUnavailableError, DependencyUnavailable),
    (IdentityError, Unauthorized),
    (LoginRefusedError, Forbidden),
    (Day2UnavailableError, DependencyUnavailable),
    (ServerNotFoundError, NotFound),
    (ServerScanNotConfiguredError, FeatureDisabled),
    (ServerScanUnavailableError, DependencyUnavailable),
    (NodeNotInClusterError, NodeNotInCluster),
    (WorkflowsNotConfiguredError, FeatureDisabled),
    (WorkflowsUnavailableError, DependencyUnavailable),
    (UninstallAlreadyRunningError, UninstallAlreadyRunning),
    (UpgradeAlreadyRunningError, UpgradeAlreadyRunning),
    (UpgradeDecisionRefusedError, UpgradeDecisionRefused),
    (UpgradeTargetsRefusedError, UpgradeTargetsRefused),
    (AddServerAlreadyRunningError, AddServerAlreadyRunning),
    (ScaleAlreadyRunningError, ScaleAlreadyRunning),
    (AmbiguousStartError, AmbiguousWrite),
    (AmbiguousDecisionError, AmbiguousWrite),
    (SegmentsManagerUnavailableError, DependencyUnavailable),
    (NetworkNotImportedError, NetworkNotImported),
    (ReadOnlyNetworkError, Forbidden),
)


def to_app_error(error: Day1Error) -> AppError:
    """The problem a day1 error becomes."""
    details: dict[str, object] = {}
    if isinstance(error, InvalidInputError) and error.problems:
        details["problems"] = list(error.problems)
    if isinstance(error, PlacementChangedError):
        details["pick"] = error.pick
    for domain_type, app_type in _MAPPING:
        if isinstance(error, domain_type):
            return app_type(str(error), details=details)
    return AppError(str(error), details=details)


def register_day1_error_handlers(app: FastAPI) -> None:
    """Route day1 errors (and invalid repo paths from user input) through the problem shape."""
    register_domain_errors(app, Day1Error, to_app_error)

    @app.exception_handler(InvalidRepoPathError)
    async def handle_bad_path(request: Request, exc: InvalidRepoPathError) -> JSONResponse:
        return app_error_response(request, ValidationFailed(f"not a valid name: {exc}"))
