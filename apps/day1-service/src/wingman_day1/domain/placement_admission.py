"""A create's MCE, checked again against the placement at create (ADR-0050).

The form sends the pick it showed (:class:`Choice`); an admin may choose
another candidate that passes every check, with a reason. :func:`admit`
accepts the MCE or says why not.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Final

from wingman_day1.domain.errors import InvalidInputError, PlacementChangedError
from wingman_day1.domain.placement import Placement

MAX_REASON: Final = 500
"""The longest override reason, in characters, after its whitespace is folded."""
_SPACES = re.compile(r"\s+")


class Decision(StrEnum):
    """How a create came out of the placement check (the metric's ``decision``)."""

    PICKED = "picked"
    OVERRIDE = "override"
    REFUSED = "refused"


@dataclass(frozen=True, slots=True)
class Choice:
    """What the form sends with a create: the pick it showed, and an override's reason."""

    pick: str | None = None
    reason: str | None = None


@dataclass(frozen=True, slots=True)
class Admission:
    """A create's MCE, accepted: Wingman's pick, or an admin's other choice with its reason."""

    placement: Placement
    chosen: str
    reason: str | None = None

    @property
    def override(self) -> bool:
        """Whether an admin chose another MCE than Wingman's pick."""
        return self.chosen != self.placement.pick

    @property
    def decision(self) -> Decision:
        """For the metric."""
        return Decision.OVERRIDE if self.override else Decision.PICKED


def fold_reason(text: str | None) -> str:
    """An override reason on one line: every run of whitespace becomes one space."""
    return _SPACES.sub(" ", text or "").strip()


def admit(placement: Placement, chosen: str, choice: Choice | None) -> Admission:
    """Accept ``chosen`` for a create, or say why not.

    - It must pass every check (422).
    - It is the pick: accepted.
    - It passes but is not the pick: an override, which needs a reason (422),
      unless the form showed it as the pick and the pick has moved since,
      which is a stale form (409, :class:`PlacementChangedError`).
    """
    inputs = placement.inputs
    pick = placement.pick
    if pick is None:
        raise InvalidInputError(
            f"No {inputs.env} MCE at {inputs.site} can take this cluster",
            [
                *placement.problems,
                *(f"{c.mce}: {f}" for c in placement.candidates for f in c.failures),
            ],
        )
    candidate = placement.candidate(chosen)
    if candidate is None:
        names = ", ".join(c.mce for c in placement.candidates)
        raise InvalidInputError(
            f"MCE {chosen} is not a {inputs.env} MCE of site {inputs.site}",
            [f"the {inputs.env} MCEs of {inputs.site} are {names}"],
        )
    if not candidate.eligible:
        raise InvalidInputError(f"MCE {chosen} cannot take this cluster", candidate.failures)
    if chosen == pick:
        return Admission(placement, chosen)
    reason = fold_reason(choice.reason if choice else None)[:MAX_REASON]
    if reason:
        return Admission(placement, chosen, reason)
    if choice is not None and choice.pick == chosen:
        raise PlacementChangedError(
            f"Wingman's pick changed from {chosen} to {pick} since the form showed it: "
            f"{placement.why} Review the placement and choose again",
            pick=pick,
        )
    raise InvalidInputError(
        f"Choosing {chosen} over Wingman's pick {pick} needs a reason",
        [f"placement.reason: say why {chosen} and not {pick} ({placement.why})"],
    )
