"""The Quick Links launcher's links file (ADR-0052)."""

from __future__ import annotations

from typing import Protocol


class LinksFileSource(Protocol):
    """The team's links file, as text (ADR-0052)."""

    @property
    def path(self) -> str:
        """Where it is read from, for the page to name."""
        ...

    async def read(self) -> str | None:
        """Its text; ``None`` when there is no file. Raises ``LinksFileUnreadableError``."""
        ...
