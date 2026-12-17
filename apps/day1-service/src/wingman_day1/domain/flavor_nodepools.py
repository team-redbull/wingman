"""A flavor cluster's logical nodepools are its flavor's (ADR-0075, points 1a and 8).

The user (2026-12-17): "of course we can create a logical nodepool, but only
from the flavor". A flavor's nodepool is a **logical nodepool**: a name, one
configuration, and the node types the customer picks for it. Its name is the
nodepool's ``name_suffix`` (the suffix ADR-0071 lets a person add): every
NodePool of it is named ``<InfraEnv>-<name>``, whatever its node type and
zone, and that name is how drift, sync and Edit cluster find it again
(``logical_pools.by_name``).

- **A flavor's save** (:func:`flavor_problems`, through
  ``specs.rule_problems``): every nodepool has a name, unique in the flavor.
- **A create** (:func:`create_problems`, :func:`with_flavor_names`): a named
  nodepool's suffix is the flavor's name, which day1 writes when the request
  leaves it out; and from a flavor that names every nodepool, the request
  has no more nodepools than the flavor declares.
- **An edit** (:func:`edit_problems`): a NodePool the edit adds to a cluster
  of a flavor that names every nodepool is of one of the flavor's logical
  nodepools, or of one the file already has (an older cluster's, read by
  position); never a new one.

**A flavor saved before names were required** (one of its nodepools has no
``name_suffix``) still loads, with the missing names as its warnings, and
works as before until a save gives them (the safe default, ADR-0075's
upgrade note): an unnamed nodepool is the logical nodepool with the empty
name, whose NodePools are ``<InfraEnv>`` (what every cluster made from it
has, read by name when unique, else by position); at create the person's
suffix still names it, and the create may add nodepools and an edit
NodePools, as before. A cluster without a flavor is not concerned.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final, cast

from wingman_day1.domain.logical_pools import name_of
from wingman_day1.domain.nodepool_names import (
    SUFFIX_INPUT,
    entry_key,
    infra_env_of,
    nodepool_entries,
)

ADR: Final = "ADR-0075"


def _text(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def flavor_names(values: Mapping[str, object], count: int) -> tuple[str | None, ...]:
    """The flavor's ``count`` nodepools' names, in order; ``None`` for one without a name."""
    given = dict(nodepool_entries(values, "nodepools"))
    return tuple(_text(given.get(i, {}).get(SUFFIX_INPUT)) for i in range(count))


def all_named(names: Sequence[str | None]) -> bool:
    """Whether the flavor names every nodepool it has, as a flavor saved under ADR-0075 does."""
    return bool(names) and all(name is not None for name in names)


def shown(names: Sequence[str | None]) -> str:
    """The flavor's logical nodepools as a problem names them: ``primary, replicas``."""
    return ", ".join(name or "(no name)" for name in names) or "none"


def flavor_problems(values: Mapping[str, object], count: int) -> list[str]:
    """Why a flavor's nodepools' names may not be saved: each needs one, each its own."""
    problems: list[str] = []
    seen: dict[str, int] = {}
    for index, name in enumerate(flavor_names(values, count)):
        at = f"nodepools[{index}].{SUFFIX_INPUT}"
        if name is None:
            problems.append(
                f"{at}: a flavor's nodepool needs a name: its NodePools are named "
                f"<InfraEnv>-<name> ({ADR})"
            )
        elif name in seen:
            problems.append(
                f"{at}: {name} is nodepools[{seen[name]}]'s name already; each logical "
                f"nodepool of a flavor has its own ({ADR})"
            )
        if name is not None:
            seen.setdefault(name, index)
    return problems


def create_problems(
    inputs: Mapping[str, object], names: Sequence[str | None], *, flavor: str
) -> list[str]:
    """Why a create's nodepools are not the flavor's logical nodepools; empty when they are.

    A named nodepool's suffix, when the request gives one, is the flavor's
    name; a request from a flavor that names every nodepool names no more
    nodepools than it declares (an older flavor's create may add some).
    """
    raw = inputs.get("nodepools")
    sent = len(cast("Sequence[object]", raw)) if isinstance(raw, (list, tuple)) else 0
    problems = [
        f"nodepools[{index}]: flavor {flavor} has {len(names)} logical nodepools "
        f"({shown(names)}); a logical nodepool comes only from the flavor ({ADR})"
        for index in range(len(names), sent)
        if all_named(names)
    ]
    for index, pool in nodepool_entries(inputs, "nodepools"):
        want = names[index] if index < len(names) else None
        given = _text(pool.get(SUFFIX_INPUT))
        if want is not None and given is not None and given != want:
            problems.append(
                f"nodepools[{index}].{SUFFIX_INPUT}: {given!r} is not {want!r}: the flavor names "
                f"this logical nodepool, and its NodePools are <InfraEnv>-{want} ({ADR})"
            )
    return problems


def with_flavor_names(
    inputs: Mapping[str, object], names: Sequence[str | None]
) -> dict[str, object]:
    """The inputs with each named flavor nodepool's ``name_suffix`` the flavor's name."""
    raw = inputs.get("nodepools")
    if not isinstance(raw, (list, tuple)):
        return dict(inputs)
    pools: list[object] = []
    for index, item in enumerate(cast("Sequence[object]", raw)):
        name = names[index] if index < len(names) else None
        if isinstance(item, Mapping) and name is not None:
            pools.append({**cast("Mapping[str, object]", item), SUFFIX_INPUT: name})
        else:
            pools.append(item)
    return {**inputs, "nodepools": pools}


def edit_problems(
    old: Mapping[str, object],
    new: Mapping[str, object],
    names: Sequence[str | None],
    *,
    flavor: str,
    cluster_name: str | None = None,
) -> list[str]:
    """Why an edit of a flavor cluster's file adds a NodePool of no logical nodepool it has.

    A NodePool the edit adds (``nodepool_names.entry_key``: one the old file
    does not have) and that draws from an InfraEnv must be named after one of
    the flavor's logical nodepools, or after one the old file already has (a
    cluster made before names, read by position). One not named by the rule
    at all is ``nodepool_names.edit_problems``' to refuse. An older flavor
    (a nodepool without a name) leaves the edit as before.
    """
    if not all_named(names):
        return []
    old_entries = nodepool_entries(old, "nodepool")
    kept = {name_of(entry) for _, entry in old_entries} - {None}
    allowed = {name or "" for name in names} | cast("set[str]", kept)
    before = {entry_key(i, entry, cluster_name) for i, entry in old_entries}
    problems: list[str] = []
    for index, entry in nodepool_entries(new, "nodepool"):
        if entry_key(index, entry, cluster_name) in before or infra_env_of(entry) is None:
            continue
        name = name_of(entry)
        if name is None or name in allowed:
            continue
        what = f"its name ends in -{name}" if name else "its name is its InfraEnv alone"
        problems.append(
            f"nodepool[{index}].name: NodePool {entry.get('name')} is of no logical nodepool of "
            f"flavor {flavor} ({shown(names)}): {what}; a logical nodepool comes only from the "
            f"flavor ({ADR})"
        )
    return problems
