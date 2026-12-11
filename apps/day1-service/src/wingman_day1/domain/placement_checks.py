"""The checks a candidate MCE must pass before it is ranked (ADR-0050).

Each candidate is checked on what the person chose (:class:`PlacementInputs`)
and what Wingman read about it (:class:`McePicture`): it hosts the version,
it has the free pods, it has every InfraEnv the nodepools name, and Wingman
could read it. Without live MCE reads the last three are ``not_checked``.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_day1.domain.mce_capacity import FreePods, PoolSupply, SpareServers, Supply
from wingman_day1.domain.names import Env
from wingman_day1.domain.openshift_versions import OpenShiftVersions

_SHOWN_VERSIONS: Final = 6


class Check(StrEnum):
    """A required check; failing one takes a candidate out."""

    VERSION = "version"
    FREE_PODS = "free_pods"
    SERVERS = "servers"
    READABLE = "readable"


class Status(StrEnum):
    """How a check came out."""

    PASS = "pass"  # noqa: S105 - a check's outcome, not a password
    FAIL = "fail"
    UNKNOWN = "unknown"
    NOT_CHECKED = "not_checked"
    """Wingman did not look: live MCE reads are off. Unlike unknown, it does not block."""


LIVE_READS_OFF: Final = "Not checked: live MCE reads are off (CLUSTER_STATUS_ENABLED=false)."
"""Why a check that needs the MCE's own API was not made."""


@dataclass(frozen=True, slots=True)
class CheckResult:
    """One check of one candidate, with one sentence on why."""

    check: Check
    status: Status
    detail: str


@dataclass(frozen=True, slots=True)
class PlacementInputs:
    """What the person chose."""

    site: str
    env: Env
    version: str | None
    """A bare release, ``4.18.22``; ``None`` until one is chosen."""
    owner: str | None
    """The mador; ``None`` skips the first ranking step."""
    flavor: str | None
    min_free_pods: int
    needs: tuple[tuple[str, int], ...] = ()
    """Replicas the new cluster needs per server pool (InfraEnv), summed, sorted."""


@dataclass(frozen=True, slots=True)
class McePicture:
    """What Wingman read about one candidate."""

    mce: str
    versions: OpenShiftVersions
    clusters: int
    """Cluster files under the MCE, and open merge requests that create one there."""
    open_creates: int
    """Of ``clusters``, the open create merge requests."""
    owner_clusters: int | None
    """Of ``clusters``, the owner's; ``None`` without an owner."""
    spare: SpareServers | None
    """``None`` when unknown; ``spare_detail`` says why."""
    spare_detail: str | None
    pods: FreePods | None
    """``None`` when the MCE could not be read; ``hub_error`` says why."""
    hub_error: str | None = None
    server_pools: tuple[PoolSupply, ...] = ()
    """Per need, whether the MCE has its InfraEnvs, and their spares."""
    agents_error: str | None = None
    """Why the MCE's InfraEnvs or Agents could not be read, when they could not."""
    live: bool = True
    """``False`` when live MCE reads are off: nothing was asked of the MCE itself."""


def version_check(offered: OpenShiftVersions, version: str | None) -> CheckResult:
    """The MCE hosts the version (ADR-0034); unknown until a version is chosen."""
    if version is None:
        return CheckResult(Check.VERSION, Status.UNKNOWN, "Choose an OpenShift version.")
    if version in offered.versions:
        return CheckResult(Check.VERSION, Status.PASS, f"Hosts OpenShift {version}.")
    if not offered.versions:
        why = " ".join(offered.problems) or "Its upgrade file offers none."
        return CheckResult(Check.VERSION, Status.FAIL, f"Hosts no OpenShift version: {why}")
    return CheckResult(
        Check.VERSION,
        Status.FAIL,
        f"Does not host OpenShift {version}; it hosts {_some(offered.versions)}.",
    )


def free_pods_check(pods: FreePods | None, minimum: int) -> CheckResult:
    """At least ``minimum`` free pods; unknown when the MCE could not be read."""
    if pods is None:
        return CheckResult(
            Check.FREE_PODS, Status.UNKNOWN, "Unknown: Wingman could not read the MCE."
        )
    status = Status.PASS if pods.free >= minimum else Status.FAIL
    return CheckResult(
        Check.FREE_PODS, status, f"{pods.free} free pods; a new cluster needs {minimum}."
    )


_SUPPLY_STATUS: Final = {
    Supply.PRESENT: Status.PASS,
    Supply.MISSING: Status.FAIL,
    Supply.UNKNOWN: Status.UNKNOWN,
}


def servers_check(
    server_pools: Sequence[PoolSupply], agents_error: str | None = None
) -> CheckResult:
    """The MCE has every InfraEnv the nodepools name (ADR-0050's 2026-12-04 amendment).

    One it lacks fails the check; InfraEnvs it could not read (and none
    lacking) make it unknown; with no node type named yet there is nothing to
    check. Its free Agents are spares, kept for repairs: each server pool's
    detail says how many, and they never decide the check.
    """
    if not server_pools:
        return CheckResult(Check.SERVERS, Status.PASS, "No nodepool names a node type yet.")
    statuses = {_SUPPLY_STATUS[supply.status] for supply in server_pools}
    status = next(s for s in (Status.FAIL, Status.UNKNOWN, Status.PASS) if s in statuses)
    detail = "; ".join(supply.detail for supply in server_pools) + "."
    if agents_error is not None and status is Status.UNKNOWN:
        detail += f" {agents_error}"
    return CheckResult(Check.SERVERS, status, detail)


def readable_check(hub_error: str | None) -> CheckResult:
    """Wingman read the MCE's nodes and pods. An MCE it cannot read is never picked."""
    if hub_error is not None:
        return CheckResult(
            Check.READABLE,
            Status.FAIL,
            f"Wingman could not read its nodes and pods: {hub_error}",
        )
    return CheckResult(Check.READABLE, Status.PASS, "Wingman read its nodes and pods.")


def checks_of(picture: McePicture, inputs: PlacementInputs) -> tuple[CheckResult, ...]:
    """Every required check of one candidate, in order.

    Without live MCE reads the three that need the MCE's own API are not made.
    """
    if not picture.live:
        return (
            version_check(picture.versions, inputs.version),
            CheckResult(Check.FREE_PODS, Status.NOT_CHECKED, LIVE_READS_OFF),
            CheckResult(Check.SERVERS, Status.NOT_CHECKED, LIVE_READS_OFF),
            CheckResult(Check.READABLE, Status.NOT_CHECKED, LIVE_READS_OFF),
        )
    return (
        version_check(picture.versions, inputs.version),
        free_pods_check(picture.pods, inputs.min_free_pods),
        servers_check(picture.server_pools, picture.agents_error),
        readable_check(picture.hub_error),
    )


def _some(versions: Sequence[str]) -> str:
    shown = ", ".join(versions[:_SHOWN_VERSIONS])
    more = len(versions) - _SHOWN_VERSIONS
    return f"{shown} and {more} more" if more > 0 else shown
