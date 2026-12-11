"""A NodePool's update in progress, its problems, and the MachineSet a Replace rollout moves to.

What the pool's conditions and its MachineSets say (ADR-0038); a node's own
rules are :mod:`wingman_day1.domain.node_states`.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final

from wingman_day1.domain.machines import MachineSetObservation, condition, one_line, sentence
from wingman_day1.domain.status import INPLACE_FAILED, UPDATE_CONDITIONS, Condition

IN_PLACE: Final = "InPlace"
REPLACE: Final = "Replace"
PROBLEM_CONDITIONS: Final = ("Ready", "AllMachinesReady", "AllNodesHealthy")
_PROGRESS: Final = re.compile(r"Total Nodes: (\d+)\. Upgraded: (\d+)")
_DEGRADED: Final = re.compile(r"Node (\S+) in nodepool degraded: (.*)", re.DOTALL)


@dataclass(frozen=True, slots=True)
class UpdateProgress:
    """An in-place update's ``Total Nodes: n. Upgraded: k``."""

    total: int
    updated: int


@dataclass(frozen=True, slots=True)
class PoolUpdate:
    """A NodePool update in progress (or failed in place)."""

    kind: str
    """``version``, ``config`` or ``machine_template``."""
    message: str
    progress: UpdateProgress | None = None
    failed: bool = False


def pool_update(
    conditions: tuple[Condition, ...], machine_sets: Iterable[MachineSetObservation] = ()
) -> PoolUpdate | None:
    """The update in progress: the first updating condition that is not False.

    An in-place update that failed is False with ``InplaceUpgradeFailed``; it
    is still shown, with ``failed`` set. Progress comes from the condition's
    text (4.19+ operators) or the MachineSet's annotation (4.16 to 4.18).
    """
    for kind_type, kind in UPDATE_CONDITIONS:
        found = condition(conditions, kind_type)
        if found is None or (found.status == "False" and found.reason != INPLACE_FAILED):
            continue
        progress = update_progress(found.message)
        if progress is None:
            progress = next(
                (p for s in machine_sets if (p := update_progress(s.upgrade_in_progress))), None
            )
        return PoolUpdate(
            kind=kind,
            message=found.message,
            progress=progress,
            failed=found.reason == INPLACE_FAILED,
        )
    return None


def update_progress(text: str | None) -> UpdateProgress | None:
    """``Total Nodes: n. Upgraded: k`` from an in-place update's text."""
    found = _PROGRESS.search(text or "")
    return UpdateProgress(total=int(found[1]), updated=int(found[2])) if found else None


def degraded_node(
    conditions: tuple[Condition, ...], machine_sets: Iterable[MachineSetObservation] = ()
) -> tuple[str, str] | None:
    """The Node an in-place update names as degraded, and why.

    The text is ``Node <n> in nodepool degraded: <reason>``, in a failed
    updating condition (4.19+) or the MachineSet's annotation.
    """
    texts = [
        c.message
        for kind, _ in UPDATE_CONDITIONS
        if (c := condition(conditions, kind)) is not None and c.reason == INPLACE_FAILED
    ]
    texts += [s.upgrade_degraded for s in machine_sets if s.upgrade_degraded]
    for text in texts:
        found = _DEGRADED.search(text)
        if found:
            return found[1], sentence(found[2]) or "degraded"
    return None


def pool_problems(conditions: tuple[Condition, ...]) -> tuple[str, ...]:
    """The pool's ``Ready``, ``AllMachinesReady``, ``AllNodesHealthy`` that are not True.

    Each is ``Type: reason: message``, empty parts left out, the message on one line.
    """
    problems = []
    for kind in PROBLEM_CONDITIONS:
        found = condition(conditions, kind)
        if found is not None and found.status != "True":
            parts = (kind, found.reason, one_line(found.message))
            problems.append(": ".join(part for part in parts if part))
    return tuple(problems)


def newest_machine_set(machine_sets: Sequence[MachineSetObservation]) -> str | None:
    """The MachineSet with the highest revision: the one a Replace rollout moves to."""
    revised = [s for s in machine_sets if s.revision is not None]
    if not revised:
        return None
    return max(revised, key=lambda s: (s.revision or 0, s.name)).name
