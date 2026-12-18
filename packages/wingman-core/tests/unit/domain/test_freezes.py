"""Change freezes (ADR-0079): when one is active, what it covers, which writes it refuses."""

from __future__ import annotations

import datetime as dt

import pytest
from hypothesis import given
from hypothesis import strategies as st

from wingman_core.domain.freezes import (
    PLATFORM,
    ChangesFrozenError,
    Freeze,
    FreezeState,
    Target,
    blocking,
    is_freeze_path,
    require_open,
    target_of,
    targets_of,
)
from wingman_core.domain.git import RepoPath

UTC = dt.UTC
NOW = dt.datetime(2026, 12, 19, 10, 0, tzinfo=UTC)
HOUR = dt.timedelta(hours=1)


def freeze(
    name: str = "freeze-x",
    *,
    starts: dt.datetime | None = None,
    until: dt.datetime | None = None,
    sites: tuple[str, ...] | list[str] = (),
    mces: tuple[str, ...] | list[str] = (),
) -> Freeze:
    return Freeze(name, "why", until or NOW + HOUR, starts, tuple(sites), tuple(mces))


# ── When ─────────────────────────────────────────────────────────────────────


def test_a_freeze_is_upcoming_then_active_then_ended() -> None:
    held = freeze(starts=NOW + HOUR, until=NOW + 3 * HOUR)
    assert held.state(NOW) is FreezeState.UPCOMING
    assert held.state(NOW + HOUR) is FreezeState.ACTIVE, "from is inclusive"
    assert held.state(NOW + 2 * HOUR) is FreezeState.ACTIVE
    assert held.state(NOW + 3 * HOUR) is FreezeState.ENDED, "until is exclusive"


def test_a_freeze_without_from_is_active_from_when_its_file_is_on_main() -> None:
    assert freeze().state(NOW) is FreezeState.ACTIVE
    assert freeze(until=NOW - HOUR).state(NOW) is FreezeState.ENDED


# ── What ─────────────────────────────────────────────────────────────────────


SITE1_MCE = Target("site1", "ocp4-prod-mce-site1-a")


def test_a_whole_platform_freeze_covers_everything() -> None:
    whole = freeze()
    assert whole.whole_platform
    assert all(whole.covers(t) for t in (PLATFORM, Target("site1"), SITE1_MCE))


def test_a_scoped_freeze_covers_its_sites_and_mces_and_never_the_platform() -> None:
    by_site = freeze(sites=["site1"])
    assert by_site.covers(SITE1_MCE) and by_site.covers(Target("site1"))
    assert not by_site.covers(Target("site2", "ocp4-prod-mce-site2-a"))
    assert not by_site.covers(PLATFORM), "flavors, policies and configs: only a whole freeze"
    by_mce = freeze(mces=["ocp4-prod-mce-site1-a"])
    assert by_mce.covers(SITE1_MCE)
    assert not by_mce.covers(Target("site1", "ocp4-prod-mce-site1-b"))
    assert not by_mce.covers(Target("site1")), "a site-wide write is not one MCE's"


@pytest.mark.parametrize(
    ("path", "target"),
    [
        ("sites/site1/mces/m-a/hostedClusters/c.yaml", Target("site1", "m-a")),
        ("sites/site1/mces/m-a/hostedClusters/c/redbull/values.yaml", Target("site1", "m-a")),
        ("sites/site1/mces/m-a/values.yaml", Target("site1", "m-a")),
        ("sites/site1/prod/mces/m-a/ocp4-prod-x-site1/bmhgen/values.yaml", Target("site1", "m-a")),
        ("sites/site1/prod/mces/m-a/in-cluster/backup/values.yaml", Target("site1", "m-a")),
        ("sites/site2/prep/upi/ocp4-rom-site2/values.yaml", Target("site2")),
        ("sites/site1/upi/hub/values.yaml", Target("site1")),
        ("sites/site1/values.yaml", Target("site1")),
        ("sites/configValues.yaml", PLATFORM),
        ("specs/agent.yaml", PLATFORM),
        ("policies/max-nodes.yaml", PLATFORM),
        ("mc-files/x.bu", PLATFORM),
        ("operators/chart/values.yaml", PLATFORM),
        ("defaults/prod/exclusions.yaml", PLATFORM),
    ],
)
def test_a_changed_file_targets_what_its_folders_say(path: str, target: Target) -> None:
    assert target_of(RepoPath(path)) == target


def test_freeze_policies_are_no_target_so_a_freeze_can_always_be_lifted() -> None:
    assert is_freeze_path(RepoPath("policies/freeze-holidays.yaml"))
    assert not is_freeze_path(RepoPath("policies/max-nodes.yaml"))
    assert not is_freeze_path(RepoPath("other/freeze-x.yaml"))
    paths = [RepoPath("policies/freeze-a.yaml"), RepoPath("specs/x.yaml")]
    assert targets_of(paths) == [PLATFORM]
    assert targets_of([RepoPath("policies/freeze-a.yaml")]) == []


# ── Which writes ─────────────────────────────────────────────────────────────


def test_the_active_freeze_ending_last_refuses_and_says_why_until_when() -> None:
    short = freeze("freeze-a", until=NOW + HOUR)
    long = freeze("freeze-b", until=NOW + 5 * HOUR, sites=["site1"])
    later = freeze("freeze-c", starts=NOW + HOUR, until=NOW + 9 * HOUR)
    gone = freeze("freeze-d", until=NOW - HOUR)
    found = blocking([short, long, later, gone], [SITE1_MCE], NOW)
    assert found is long
    assert blocking([short, long], [Target("site2", "m")], NOW) is short
    with pytest.raises(ChangesFrozenError) as caught:
        require_open([long], [SITE1_MCE], NOW)
    assert caught.value.freeze is long
    assert str(caught.value) == "changes are frozen until 2026-12-19 15:00 UTC (freeze-b): why"
    require_open([long, later, gone], [Target("site2", "m")], NOW)  # nothing refuses


@given(
    hours=st.integers(min_value=-48, max_value=48),
    site=st.sampled_from(["site1", "site2", None]),
)
def test_a_write_is_refused_exactly_when_an_active_freeze_covers_it(
    hours: int, site: str | None
) -> None:
    scoped = freeze(starts=NOW, until=NOW + 24 * HOUR, sites=["site1"])
    at = NOW + hours * HOUR
    target = Target(site, "m") if site else PLATFORM
    refused = blocking([scoped], [target], at) is not None
    assert refused == (0 <= hours < 24 and site == "site1")
