"""Logging in: OpenShift OAuth, and Wingman's own session token."""

from __future__ import annotations

from typing import Protocol

from wingman_core.domain.users import User
from wingman_day1.domain.auth import Identity


class IdentityProvider(Protocol):
    """OpenShift OAuth: where to send the browser, and who came back."""

    async def authorize_url(self) -> str:
        """The URL the login page redirects to."""
        ...

    async def identify(self, code: str) -> Identity:
        """Exchange an authorization code and read the user. Raises ``IdentityError``."""
        ...


class SessionIssuer(Protocol):
    """Issues Wingman's own session token (``wingman_core``'s SessionTokens)."""

    def issue(self, user: User) -> str:
        """A signed, short-lived token for ``user``."""
        ...
