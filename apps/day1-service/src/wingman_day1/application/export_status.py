"""Every cluster's live status for one export (ADR-0081), read within a deadline.

An export is one scrape, which gives up after a few seconds (Prometheus'
default is 10), while a hub that is down takes that long to say so. Each
cluster is read at once with the others, through the reads every page shares
(ADR-0041), and one not answered by the deadline says that as its error: a
down MCE costs its own clusters' status, never the export.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from typing import Final

from wingman_day1.application.clusters import ClusterFile
from wingman_day1.application.status import StatusService
from wingman_day1.application.tree import Day1Tree
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.status import LiveStatus

DEADLINE_SECONDS: Final = 5.0


async def export_statuses(
    status: StatusService,
    clusters: Sequence[ClusterFile],
    tree: Day1Tree,
    *,
    deadline: float = DEADLINE_SECONDS,
) -> dict[ClusterRef, LiveStatus]:
    """Each cluster's status; every one gets an entry, read, failed or late."""
    if not clusters:
        return {}
    reads = {
        c.ref: asyncio.create_task(status.status(c.ref.name, c.ref.mce, tree=tree))
        for c in clusters
    }
    try:
        _, late = await asyncio.wait(reads.values(), timeout=deadline)
    finally:
        for read in reads.values():
            read.cancel()
    return {
        c.ref: _late(c, deadline) if reads[c.ref] in late else reads[c.ref].result()
        for c in clusters
    }


def _late(cluster: ClusterFile, deadline: float) -> LiveStatus:
    return LiveStatus(
        cluster_name=cluster.ref.name,
        hosted_cluster=cluster.hosted_cluster.name,
        namespace=cluster.hosted_cluster.namespace,
        error=f"HubUnavailable: {cluster.ref.mce} did not answer within {deadline:g} seconds",
    )
