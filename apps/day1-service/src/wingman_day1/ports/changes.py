"""Applying a cluster, spec or policy change as a merge request (ADR-0017, ADR-0076)."""

from __future__ import annotations

from typing import Protocol

from wingman_day1.domain.changes import ClusterChange, PolicyChange, ProvisionResult, SpecChange


class ClusterProvisioner(Protocol):
    """Applies a cluster change. Today: a commit and a merge request (ADR-0017).

    One change is one cluster file, so each cluster's change is reviewed,
    merged or rejected on its own; importing several clusters into a flavor
    is one change each (ADR-0044).
    """

    async def apply(self, change: ClusterChange) -> ProvisionResult:
        """Propose ``change``; raises Git errors as they come (never retried)."""
        ...


class SpecChanges(Protocol):
    """Applies a spec change as a merge request in the specs project."""

    async def apply(self, change: SpecChange) -> ProvisionResult:
        """Propose ``change``; raises Git errors as they come (never retried)."""
        ...


class PolicyChanges(Protocol):
    """Applies a policy change as a merge request in the day1 project (ADR-0076)."""

    async def apply(self, change: PolicyChange) -> ProvisionResult:
        """Propose ``change``; raises Git errors as they come (never retried)."""
        ...
