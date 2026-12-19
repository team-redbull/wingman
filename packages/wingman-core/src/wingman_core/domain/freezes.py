"""Change freezes (ADR-0079): when one is active, and which writes it refuses.

A freeze is a platform policy, ``policies/freeze-<…>.yaml`` in the day1 repo
(ADR-0076). Day1 reads it; day2 asks day1 for it. Both decide here, so the
rule is written once:

- **when**: upcoming before ``starts``, active from ``starts`` (or, when the
  file names none, from the moment it is on the default branch) until
  ``until``, ended after. Nothing is written when one starts or ends.
- **what**: a write targets what its changed files say, the platform's own
  folders (``sites/<site>/mces/<mce>/...`` is that site and MCE,
  ``sites/<site>/...`` that site, anything else the whole platform); a
  workflow start targets its MCE and the MCE's site. A whole-platform freeze
  blocks every write; a scoped one a write that targets one of its sites or
  MCEs; a platform-wide write only a whole-platform freeze.
- **always allowed**: a write of nothing but freeze policies, so a freeze
  can always be lifted.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_core.domain.git import RepoPath

FREEZE_PREFIX: Final = "freeze-"
"""A freeze policy's name starts with it, and only a freeze's does."""
POLICIES_DIR: Final = "policies"
POLICY_SUFFIX: Final = ".yaml"


class FreezeState(StrEnum):
    """Where a freeze is in its time."""

    UPCOMING = "upcoming"
    ACTIVE = "active"
    ENDED = "ended"


@dataclass(frozen=True, slots=True)
class Target:
    """What a write reaches: a site and an MCE, or the whole platform (both ``None``)."""

    site: str | None = None
    mce: str | None = None

    @property
    def platform(self) -> bool:
        """A platform-wide object: flavors, policies, configs, a team's catalog and defaults."""
        return self.site is None and self.mce is None


PLATFORM: Final = Target()


@dataclass(frozen=True, slots=True)
class Freeze:
    """One freeze policy, as read."""

    name: str
    reason: str
    until: dt.datetime
    starts: dt.datetime | None = None
    """``from`` in the file; ``None``: from when it is on the default branch."""
    sites: tuple[str, ...] = ()
    mces: tuple[str, ...] = ()

    @property
    def whole_platform(self) -> bool:
        """No site and no MCE named: every write is in scope."""
        return not self.sites and not self.mces

    def state(self, now: dt.datetime) -> FreezeState:
        """Upcoming, active or ended at ``now`` (an aware time)."""
        if now >= self.until:
            return FreezeState.ENDED
        if self.starts is not None and now < self.starts:
            return FreezeState.UPCOMING
        return FreezeState.ACTIVE

    def covers(self, target: Target) -> bool:
        """Whether a write that reaches ``target`` is in this freeze's scope."""
        if self.whole_platform:
            return True
        if target.platform:
            return False
        return (target.site is not None and target.site in self.sites) or (
            target.mce is not None and target.mce in self.mces
        )


def is_freeze_name(name: str) -> bool:
    """A freeze policy's name."""
    return name.startswith(FREEZE_PREFIX)


def is_freeze_path(path: RepoPath) -> bool:
    """``policies/freeze-<…>.yaml``: a file a write may always change (ADR-0079)."""
    parts = path.parts
    return (
        len(parts) == 2
        and parts[0] == POLICIES_DIR
        and parts[1].endswith(POLICY_SUFFIX)
        and is_freeze_name(parts[1])
    )


def target_of(path: RepoPath) -> Target:
    """What a changed file reaches, by the platform's folders.

    ``sites/<site>/mces/<mce>/...`` (day1) and ``sites/<site>/<env>/mces/<mce>/...``
    (a team's day2 repo) are that MCE; any other ``sites/<site>/...`` is that
    site; the rest is the platform's.
    """
    parts = path.parts
    if len(parts) < 3 or parts[0] != "sites":
        return PLATFORM
    for at in (2, 3):
        if len(parts) > at + 2 and parts[at] == "mces":
            return Target(parts[1], parts[at + 1])
    return Target(parts[1])


def targets_of(paths: Iterable[RepoPath]) -> list[Target]:
    """What a write of these files reaches; none when it changes only freeze policies."""
    return [target_of(p) for p in paths if not is_freeze_path(p)]


def blocking(
    freezes: Iterable[Freeze], targets: Sequence[Target], now: dt.datetime
) -> Freeze | None:
    """The active freeze that refuses a write reaching ``targets``; the one ending last."""
    found = [
        f
        for f in freezes
        if f.state(now) is FreezeState.ACTIVE and any(f.covers(t) for t in targets)
    ]
    return max(found, key=lambda f: (f.until, f.name)) if found else None


def frozen_message(freeze: Freeze) -> str:
    """The refusal's ``detail``: what, until when, and why."""
    until = freeze.until.astimezone(dt.UTC).strftime("%Y-%m-%d %H:%M UTC")
    return f"changes are frozen until {until} ({freeze.name}): {freeze.reason}"


class ChangesFrozenError(Exception):
    """A write in an active freeze's scope: refused, never retried (``423 CHANGES_FROZEN``)."""

    def __init__(self, freeze: Freeze) -> None:
        """``freeze`` is the active freeze that refuses it."""
        super().__init__(frozen_message(freeze))
        self.freeze = freeze


def require_open(freezes: Iterable[Freeze], targets: Sequence[Target], now: dt.datetime) -> None:
    """Raise ``ChangesFrozenError`` when an active freeze covers one of ``targets``."""
    found = blocking(freezes, targets, now)
    if found is not None:
        raise ChangesFrozenError(found)
