"""The check every day1 and specs merge request passes before its commit (ADR-0079)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from wingman_core.domain.git import RepoPath


class WriteGate(Protocol):
    """Refuses a write while an active change freeze covers what it changes."""

    async def require_open(self, paths: Sequence[RepoPath]) -> None:
        """Raise ``ChangesFrozenError`` when a freeze covers one of ``paths``' targets.

        A write of nothing but freeze policies is always open, so a freeze
        can always be lifted.
        """
        ...
