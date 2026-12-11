"""A flavor rollout's merge requests and what it counts (ADR-0044)."""

from __future__ import annotations

from typing import Protocol

from wingman_core.domain.merge_request import MergeRequest, MergeRequestRef
from wingman_day1.domain.changes import ClusterChange
from wingman_day1.domain.rollout import RolloutOutcome, RolloutTrigger


class RolloutMergeRequests(Protocol):
    """Day1 MRs that move a cluster to a flavor version, on a branch that names them (ADR-0044).

    The branch is ``mr_conventions.rollout_branch(flavor, version, cluster)``:
    a second run, or a second replica, finds the branch or its MR instead of
    opening another. Nothing is retried (ADR-0006).
    """

    async def branch_exists(self, branch: str) -> bool:
        """Whether ``branch`` exists in the day1 project."""
        ...

    async def open(self, change: ClusterChange, *, branch: str) -> MergeRequest:
        """Commit ``change`` on the new branch ``branch`` and open its MR (labelled ``rollout``)."""
        ...

    async def open_for_branch(self, change: ClusterChange, *, branch: str) -> MergeRequest:
        """Open the MR of ``branch``, which an earlier run committed to; no new commit."""
        ...

    async def supersede(self, old: MergeRequestRef, *, note: str) -> None:
        """Comment ``note`` on the open MR ``old``, then close it."""
        ...


class RolloutEvents(Protocol):
    """Counts what flavor rollouts do (``wingman_rollout_*``, docs/ops/metrics.md)."""

    def run(self, trigger: RolloutTrigger) -> None:
        """A run started."""
        ...

    def merge_request(self, outcome: RolloutOutcome) -> None:
        """A run did ``outcome`` with one cluster's MR."""
        ...
