"""One export's live statuses: read together, and never later than the deadline (ADR-0081)."""

from __future__ import annotations

import asyncio
from typing import cast

import pytest

from wingman_day1.application.clusters import ClusterFile
from wingman_day1.application.export_status import export_statuses
from wingman_day1.application.status import StatusService
from wingman_day1.application.tree import Day1Tree
from wingman_day1.domain.cluster_header import Provenance
from wingman_day1.domain.names import HostedClusterNaming, describe_cluster
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.status import LiveStatus

TREE = cast("Day1Tree", object())


def cluster(name: str, mce: str) -> ClusterFile:
    return ClusterFile(
        ref=ClusterRef("site1", mce, name),
        content="",
        last_commit_id="c",
        naming=describe_cluster(name, site="site1"),
        hosted_cluster=HostedClusterNaming().for_file(name),
        provenance=Provenance(),
        values=None,
    )


class Statuses:
    """A ``StatusService`` whose MCE ``down`` never answers."""

    def __init__(self) -> None:
        self.cancelled: list[str] = []

    async def status(self, name: str, mce: str, *, tree: Day1Tree) -> LiveStatus:
        assert tree is TREE
        if mce == "down":
            try:
                await asyncio.Event().wait()
            except asyncio.CancelledError:
                self.cancelled.append(name)
                raise
        return LiveStatus(name, f"ocp4-{name}", f"hcp-{name}", ocp_version=mce)


async def test_a_down_mce_costs_its_own_clusters_status_and_no_time() -> None:
    fake = Statuses()
    # One name on two MCEs: each keeps its own answer
    clusters = [cluster("ocp4-prod-a-site1", mce) for mce in ("up", "down", "other")]
    found = await export_statuses(cast("StatusService", fake), clusters, TREE, deadline=0.05)
    await asyncio.sleep(0)
    up, down, other = (found[c.ref] for c in clusters)
    assert (up.ocp_version, other.ocp_version) == ("up", "other")
    assert down.error == "HubUnavailable: down did not answer within 0.05 seconds"
    assert (down.hosted_cluster, down.namespace) == ("ocp4-prod-a-site1", "hcp-prod-a-site1")
    assert fake.cancelled == ["ocp4-prod-a-site1"], "a late read does not run on"


async def test_no_cluster_no_read_and_a_repo_error_fails_the_export() -> None:
    assert await export_statuses(cast("StatusService", Statuses()), [], TREE) == {}

    class Broken(Statuses):
        async def status(self, name: str, mce: str, *, tree: Day1Tree) -> LiveStatus:
            raise RuntimeError("GitLab is down")

    with pytest.raises(RuntimeError, match="GitLab is down"):
        await export_statuses(
            cast("StatusService", Broken()), [cluster("ocp4-prod-a-site1", "up")], TREE
        )
