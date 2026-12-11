"""The null adapters answer as their switched-off feature did when the port was ``None``."""

from __future__ import annotations

import pytest

from wingman_day1.domain.errors import IdentityError
from wingman_day1.infrastructure.null import NO_OAUTH, NullIdentityProvider
from wingman_day1.ports.auth import IdentityProvider


async def test_without_oauth_there_is_no_login_page_and_no_login() -> None:
    identity: IdentityProvider = NullIdentityProvider()
    assert await identity.authorize_url() == ""
    with pytest.raises(IdentityError) as refused:
        await identity.identify("code-admin")
    assert str(refused.value) == NO_OAUTH == "OpenShift OAuth is not configured in this deployment"
