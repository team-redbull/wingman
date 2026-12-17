"""An edit may not break its flavor (ADR-0075, point 2; ADR-0026's 2026-12-17 amendment).

A person's edit of a flavor cluster's file (Edit cluster, the edit of a
pending merge request) is measured with drift's own comparison
(``value_drift``) against the flavor at the version the cluster is on
(ADR-0044), once on the file before the edit and once after. A lock the file
held before and does not hold after is one the edit breaks, and is refused.
One already drifted before (changed outside Wingman, or before the cluster
joined its flavor) blocks no unrelated edit, and is not refused when the edit
leaves it drifted: drift stays the record of changes made outside Wingman.

A lock is held per NodePool: ``nodepools[0].configs`` on each NodePool of the
flavor's first logical nodepool, the configs and tuning rules on every
NodePool, each NodePool found by the name the chart renders, so adding or
removing another NodePool moves no lock. A NodePool the edit adds holds what
the flavor locks there. A flavor position the edited file no longer has is no
broken lock: ADR-0075 rejects refusing the removal of a flavor's nodepool.
Replicas are never a lock (ADR-0026's 2026-12-03 amendment; ``value_drift``
skips them).

The header's link to the flavor (``# specName``, ``# specVersion``) is not an
edit's to change either: a new version reaches the cluster through its own
merge request (Sync to flavor, a rollout; ADR-0044), another flavor through
its import.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import Final, cast

from wingman_day1.domain.cluster_header import Provenance
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.specs import ClusterSpec
from wingman_day1.domain.value_drift import ValueDrift, show_value, value_drift

CHANGE_THE_FLAVOR: Final = (
    "change the flavor instead (a new version reaches this cluster through its own merge request)"
)


def held_at(drift: ValueDrift) -> tuple[str, ...]:
    """Where a lock is held: the lock, and its NodePool by name (else the file key)."""
    if drift.nodepool is not None:
        tail = tuple(str(segment) for segment in drift.file_key.segments[2:])
        return (str(drift.lock), drift.nodepool.name, *tail)
    return (str(drift.lock), str(drift.file_key))


def _position_gone(drift: ValueDrift) -> bool:
    """A flavor position the file has no nodepool for: a removed nodepool, never a broken lock."""
    return drift.nodepool is None and drift.file_key.segments[0] == "nodepool"


def broken_locks(
    before: Sequence[ValueDrift], after: Sequence[ValueDrift]
) -> tuple[ValueDrift, ...]:
    """The locks held in ``before``'s file that ``after``'s does not hold, in ``after``'s order."""
    drifted = {held_at(drift) for drift in before}
    return tuple(d for d in after if held_at(d) not in drifted and not _position_gone(d))


def shown(value: object) -> str:
    """A locked value as a refusal names it: configs by name, labels and text as JSON."""
    if isinstance(value, list):
        entries = cast("Sequence[object]", value)
        if entries and all(isinstance(e, Mapping) and "source" in e for e in entries):
            return show_value(value)  # image mirrors: source → mirror, ...
        names = (
            str(cast("Mapping[str, object]", e).get("name")) if isinstance(e, Mapping) else str(e)
            for e in entries
        )
        return f"[{', '.join(names)}]"
    return json.dumps(value, sort_keys=True, default=str)


def _where(drift: ValueDrift) -> str:
    """The file key, and the NodePool's name when the chart renders one."""
    pool = drift.nodepool
    if pool is None or pool.name == f"nodepool[{pool.index}]":
        return str(drift.file_key)
    return f"{drift.file_key} ({pool.name})"


def lock_problems(spec: ClusterSpec, broken: Sequence[ValueDrift]) -> list[str]:
    """One problem per broken lock: where it is, and what the flavor locks it to."""
    flavor = f"flavor {spec.metadata.name} v{spec.metadata.version}"
    return [
        f"{_where(d)}: {flavor} locks it to {shown(d.flavor_value)}; {CHANGE_THE_FLAVOR}"
        for d in broken
    ]


def edit_lock_problems(
    spec: ClusterSpec,
    current: Mapping[str, object],
    edited: Mapping[str, object],
    *,
    cluster_name: str,
    catalog: MachineConfigCatalog,
) -> list[str]:
    """Each lock of ``spec`` (the cluster's version) that ``current`` holds and ``edited`` breaks.

    ``current`` and ``edited`` are the parsed file before and after the edit;
    ``cluster_name`` is the chart's (an explicit ``clusterName`` key wins).
    """

    def drift(values: Mapping[str, object]) -> tuple[ValueDrift, ...]:
        return value_drift(
            spec.locks(),
            values,
            cluster_name=cluster_name,
            catalog=catalog,
            flavor_nodepools=spec.nodepool_count(),
        )

    return lock_problems(spec, broken_locks(drift(current), drift(edited)))


def link_problems(before: Provenance, after: Provenance) -> list[str]:
    """Why an edit may not change the header's flavor or version; empty when it keeps them."""
    if (after.spec_name, after.spec_version) == (before.spec_name, before.spec_version):
        return []
    return [
        f"# specName, # specVersion: the header says this cluster follows flavor "
        f"{before.spec_name} v{before.spec_version}; an edit must leave it as it is (a new version "
        "reaches the cluster through its own merge request, another flavor through its import)"
    ]
