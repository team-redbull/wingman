"""The InfraEnvs the day1 cluster files name: what Wingman knows of an MCE without its hub.

Inventory Management's pools (ADR-0057's 3.19.0 amendment) and the create
form's node types (ADR-0072's 2026-12-02 amendment) fall back to them when
the MCE's own InfraEnv list is not read (live status off, or the hub
unreadable): the InfraEnvs an MCE's cluster files name are its own, or those
files' NodePools would wait for Agents forever.
"""

from __future__ import annotations

from collections.abc import Sequence

from wingman_day1.application.clusters import ClusterFile


def named_by_files(files: Sequence[ClusterFile]) -> dict[str, list[str]]:
    """Each MCE's InfraEnvs, as its day1 cluster files name them, sorted.

    Every InfraEnv a nodepool draws from: ``infraEnvName`` and its
    ``additionalInfraEnvNames`` (ADR-0064).
    """
    named: dict[str, set[str]] = {}
    for found in files:
        pools = found.values.nodepools if found.values is not None else ()
        names = {name for pool in pools for name in pool.infra_envs}
        named.setdefault(found.ref.mce, set()).update(names)
    return {mce: sorted(names) for mce, names in named.items()}
