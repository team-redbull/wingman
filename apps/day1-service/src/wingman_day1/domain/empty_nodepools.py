"""Wingman deletes only an empty NodePool (ADR-0075 point 6).

The user (2026-12-17): "we can delete a cluster, but a nodepool, it's a bit
weird". A NodePool scaled to 0 stays; Wingman offers to delete one only when
it is empty: 0 replicas in the file and no node on the hub (Edit cluster
offers **Delete NodePool** then, and only with live status, which shows the
nodes). The delete is an edit that removes the entry, proposed as any other
Edit cluster change, through the same guarded write (ADR-0006).

Day1 checks the file's half on every write of an existing cluster file
(``cluster_file.edit_problems``): an entry the edit removes (its NodePool,
``nodepool_names.entry_key``, is no longer in the file, so a rename is one
too) must have had ``replicas: 0``. Without the key the chart renders one
replica, so it is not empty.
"""

from __future__ import annotations

from collections.abc import Mapping

from wingman_day1.domain.nodepool_names import entry_key, nodepool_entries


def is_empty_in_file(entry: Mapping[str, object]) -> bool:
    """Whether the file gives the entry 0 replicas (no key is the chart's one)."""
    replicas = entry.get("replicas")
    return isinstance(replicas, int) and not isinstance(replicas, bool) and replicas == 0


def removal_problems(
    old: Mapping[str, object], new: Mapping[str, object], *, cluster_name: str | None = None
) -> list[str]:
    """Each NodePool an edit removes that the old file did not give 0 replicas."""
    after = {entry_key(i, entry, cluster_name) for i, entry in nodepool_entries(new, "nodepool")}
    problems: list[str] = []
    for index, entry in nodepool_entries(old, "nodepool"):
        key = entry_key(index, entry, cluster_name)
        if key in after or is_empty_in_file(entry):
            continue
        replicas = entry.get("replicas", "the chart's 1")
        problems.append(
            f"nodepool[{index}]: the edit removes NodePool {key}, which has {replicas} replicas; "
            "Wingman deletes only an empty NodePool: set its replicas to 0 first, and delete it "
            "once it has no node (ADR-0075)"
        )
    return problems
