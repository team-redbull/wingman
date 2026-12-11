"""Which MCE a new hosted cluster goes to, and why (ADR-0050).

The person gives the site, the environment, the OpenShift version, the
owner (the cluster's mador, ADR-0028) and the flavor with its nodepools. The
**candidates** are the MCEs at the site whose name says that environment
(ADR-0014). Each candidate is **checked**: it hosts the version (ADR-0034),
it has at least the minimum free pods on its workers, it has every InfraEnv
the nodepools name (a new cluster's nodes are servers herzi installs; the
MCE's free Agents are its spares, kept for repairs: ADR-0050's 2026-12-04
amendment), and Wingman could read it; one that fails a check is not offered,
and one whose check is unknown is never picked. The candidates
that pass are **ranked**: fewest clusters of this owner, then fewest
clusters, then most usable spare servers (an unknown count after every
known one), then name. The first is the pick.

Nothing is reserved and there is no cap: two creates at the same moment can
get the same pick, and both are accepted.

Placement always runs. Without live MCE reads (``CLUSTER_STATUS_ENABLED``
off) it decides on Git and server-scan alone: the free pods, the InfraEnvs of
each server pool and the hub read are ``not_checked``, which does not block a
pick, and the form says so (ADR-0050's amendment). An admin may choose
another candidate that passes every check, with a reason; the choice is
checked again at create (:func:`admit`) and logged (``placement_log``).
Everything here is pure: the counts come in as :class:`McePicture`.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from enum import StrEnum

from wingman_day1.domain.mce_capacity import SpareServers
from wingman_day1.domain.openshift_versions import newest_first
from wingman_day1.domain.placement_checks import (
    Check,
    CheckResult,
    McePicture,
    PlacementInputs,
    Status,
    checks_of,
)


class Step(StrEnum):
    """A ranking step, in order: where a candidate falls behind the pick."""

    OWNER_CLUSTERS = "owner_clusters"
    CLUSTERS = "clusters"
    SPARE_SERVERS = "spare_servers"
    NAME = "name"


@dataclass(frozen=True, slots=True)
class Candidate:
    """A candidate, its checks, and its place in the ranking when it passes them all."""

    picture: McePicture
    checks: tuple[CheckResult, ...]
    rank: int | None = None
    """1-based among the candidates that pass; ``None`` for the others."""
    behind_on: Step | None = None
    """For a passing candidate that is not the pick: the first step the pick beats it on."""

    @property
    def mce(self) -> str:
        """The MCE folder name."""
        return self.picture.mce

    @property
    def eligible(self) -> bool:
        """Whether every check passes, or was not made because live MCE reads are off."""
        return all(check.status in (Status.PASS, Status.NOT_CHECKED) for check in self.checks)

    @property
    def picked(self) -> bool:
        """Whether this is Wingman's pick."""
        return self.rank == 1

    @property
    def failures(self) -> tuple[str, ...]:
        """Each check that failed or is unknown, as ``<check>: <why>``."""
        return tuple(
            f"{c.check}: {c.detail}"
            for c in self.checks
            if c.status not in (Status.PASS, Status.NOT_CHECKED)
        )

    @property
    def not_checked(self) -> tuple[Check, ...]:
        """The checks Wingman did not make (live MCE reads are off)."""
        return tuple(c.check for c in self.checks if c.status is Status.NOT_CHECKED)


@dataclass(frozen=True, slots=True)
class Placement:
    """Every candidate, ranked, and the pick."""

    inputs: PlacementInputs
    candidates: tuple[Candidate, ...]
    """The passing candidates by rank, then the others by name."""
    versions: tuple[str, ...]
    """Every version some candidate hosts, newest first."""
    problems: tuple[str, ...] = ()
    server_scan_error: str | None = None
    live_reads: bool = True
    """``False`` when live MCE reads are off: free pods and servers were not checked."""

    @property
    def pick(self) -> str | None:
        """Wingman's pick; ``None`` when no candidate passes every check."""
        first = self.candidates[0] if self.candidates else None
        return first.mce if first is not None and first.picked else None

    @property
    def why(self) -> str | None:
        """One sentence on why the pick won, against the runner-up."""
        eligible = [c for c in self.candidates if c.rank is not None]
        if not eligible:
            return None
        if len(eligible) == 1:
            inputs = self.inputs
            return (
                f"{eligible[0].mce} is the only {inputs.env} MCE at {inputs.site} that passes "
                "every check."
            )
        return _why(eligible[0], eligible[1], self.inputs.owner)

    def candidate(self, mce: str) -> Candidate | None:
        """The candidate ``mce``, if it is one."""
        return next((c for c in self.candidates if c.mce == mce), None)


# ── The ranking ──────────────────────────────────────────────────────────────


def _spare_key(picture: McePicture) -> tuple[int, int]:
    """Known spare before unknown, then more usable spare first."""
    if picture.spare is None:
        return (1, 0)
    return (0, -picture.spare.usable)


def _rank_key(candidate: Candidate, *, owner: bool) -> tuple[int, int, tuple[int, int], str]:
    picture = candidate.picture
    return (
        (picture.owner_clusters or 0) if owner else 0,
        picture.clusters,
        _spare_key(picture),
        picture.mce,
    )


def behind_on(pick: Candidate, other: Candidate, *, owner: bool) -> Step:
    """The first ranking step on which ``pick`` beats ``other``."""
    first, second = pick.picture, other.picture
    if owner and (first.owner_clusters or 0) != (second.owner_clusters or 0):
        return Step.OWNER_CLUSTERS
    if first.clusters != second.clusters:
        return Step.CLUSTERS
    if _spare_key(first) != _spare_key(second):
        return Step.SPARE_SERVERS
    return Step.NAME


def place(
    inputs: PlacementInputs,
    pictures: Iterable[McePicture],
    *,
    problems: Sequence[str] = (),
    server_scan_error: str | None = None,
    live_reads: bool = True,
) -> Placement:
    """Check every candidate, rank those that pass, and pick the first.

    ``live_reads`` is ``False`` when the MCEs' own APIs were not asked (every
    picture then says so too).
    """
    judged = [Candidate(p, checks_of(p, inputs)) for p in pictures]
    owner = inputs.owner is not None
    eligible = sorted((c for c in judged if c.eligible), key=lambda c: _rank_key(c, owner=owner))
    ranked = [
        replace(c, rank=i, behind_on=None if i == 1 else behind_on(eligible[0], c, owner=owner))
        for i, c in enumerate(eligible, start=1)
    ]
    others = sorted((c for c in judged if not c.eligible), key=lambda c: c.mce)
    found: list[str] = []
    if not judged:
        found.append(
            f"{inputs.site} has no {inputs.env} MCE (ocp4-{inputs.env}-mce-{inputs.site}-<letter>)."
        )
    elif inputs.version is None:
        found.append("Choose an OpenShift version.")
    elif not ranked:
        found.append(f"No {inputs.env} MCE at {inputs.site} passes every check.")
    return Placement(
        inputs=inputs,
        candidates=(*ranked, *others),
        versions=newest_first(v for c in judged for v in c.picture.versions.versions),
        problems=(*found, *problems),
        server_scan_error=server_scan_error,
        live_reads=live_reads,
    )


def _spare_text(spare: SpareServers | None) -> str:
    return "unknown" if spare is None else str(spare.usable)


def _why(pick: Candidate, runner: Candidate, owner: str | None) -> str:
    first, second = pick.picture, runner.picture
    step = runner.behind_on or behind_on(pick, runner, owner=owner is not None)
    if step is Step.OWNER_CLUSTERS:
        return (
            f"{first.mce} has the fewest clusters of owner {owner}: {first.owner_clusters}, "
            f"against {second.owner_clusters} on {second.mce}."
        )
    if step is Step.CLUSTERS:
        tie = f"; both have {first.owner_clusters} of owner {owner}" if owner else ""
        return (
            f"{first.mce} has the fewest clusters: {first.clusters}, against {second.clusters} "
            f"on {second.mce}{tie}."
        )
    if step is Step.SPARE_SERVERS:
        tie = f", {first.owner_clusters} of them owner {owner}'s" if owner else ""
        return (
            f"{first.mce} has the most usable spare servers: {_spare_text(first.spare)}, against "
            f"{_spare_text(second.spare)} on {second.mce}; both have {first.clusters} "
            f"clusters{tie}."
        )
    return f"{first.mce} ties with {second.mce} on every count and comes first by name."
