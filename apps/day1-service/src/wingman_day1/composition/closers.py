"""What the app calls at shutdown: each adapter that holds a connection gives one."""

from __future__ import annotations

from collections.abc import Awaitable, Callable

Close = Callable[[], Awaitable[None]]
"""An adapter's ``aclose``; ``build_adapters`` collects them in the order it builds them."""
