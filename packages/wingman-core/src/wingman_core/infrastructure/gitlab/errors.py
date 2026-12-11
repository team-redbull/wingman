"""GitLab's error answers as domain errors (ADR-0002, ADR-0006)."""

from __future__ import annotations

import httpx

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


def _message(response: httpx.Response) -> str:
    """GitLab's error text; its ``message`` may be a string, a list or a dict."""
    try:
        body = response.json()
    except ValueError:
        return response.text[:500]
    raw = body.get("message", body.get("error", body)) if isinstance(body, dict) else body
    if isinstance(raw, dict):
        return "; ".join(f"{k}: {v}" for k, v in raw.items())
    if isinstance(raw, list):
        return "; ".join(str(item) for item in raw)
    return str(raw)


def error_from(response: httpx.Response, *, writing: bool, merging: bool = False) -> GitError:
    """The domain error for GitLab's error answer; a write's 5xx is ambiguous (ADR-0006)."""
    status = response.status_code
    if response.is_redirect:
        where = f"{response.request.method} {response.request.url.path}: {status}"
        return InvalidRequestError(
            f"{where} to {response.headers.get('location', '?')}: GitLab moved this project "
            "or group (renamed or transferred); point the setting or repourl at its new path"
        )
    message = _message(response)
    text = message.lower()
    where = f"{response.request.method} {response.request.url.path}: {status} {message}"
    if status == 404:
        return NotFoundError(where)
    if status in (401, 403):
        return PermissionDeniedError(where)
    if merging and status in (405, 406, 422):
        return NotMergeableError(where)
    if status == 409:
        if "already exists" in text:
            return AlreadyExistsError(where)
        return RevisionConflictError(where)
    if status == 400:
        if "already exists" in text:
            return AlreadyExistsError(where)
        if "changed since" in text or "has been updated" in text:
            return RevisionConflictError(where)
        if "doesn't exist" in text or "does not exist" in text or "on a branch" in text:
            return NotFoundError(where)
        return InvalidRequestError(where)
    if status >= 500 or status == 429:
        return AmbiguousWriteError(where) if writing else GitUnavailableError(where)
    return InvalidRequestError(where)
