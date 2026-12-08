"""Null adapters: a port's answers when this deployment has no system behind it.

The composition root puts one where the real adapter would be, so a use case
calls its port as always and gets what the switched-off feature answers; it
never checks for ``None``. A system whose absence changes what a use case
reads (no MCE hub: placement reads Git and server-scan) stays ``None`` in
``Adapters``: that absence is information, not an answer.
"""

from __future__ import annotations

from typing import Final

from wingman_day1.domain.auth import Identity
from wingman_day1.domain.errors import IdentityError

NO_OAUTH: Final = "OpenShift OAuth is not configured in this deployment"


class NullIdentityProvider:
    """``IdentityProvider`` without OpenShift OAuth: no login page to send to, no login."""

    async def authorize_url(self) -> str:
        """None: the login page offers no OpenShift login."""
        return ""

    async def identify(self, code: str) -> Identity:
        """Refused (401): nobody logs in through OpenShift here."""
        raise IdentityError(NO_OAUTH)
