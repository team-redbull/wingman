"""Another network's copy as a read-only repository (ADR-0081)."""

from __future__ import annotations

import pytest

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import EntryKind, RepoPath
from wingman_day1.infrastructure.fakes.network_series import EXAMPLE_CHANGE
from wingman_day1.infrastructure.networks.snapshot_repo import (
    SnapshotFile,
    SnapshotRepository,
    version_commit,
)

OLD = version_commit("specs/a.yaml", "1.0.0", EXAMPLE_CHANGE)
REPO = SnapshotRepository(
    name="network2/day1",
    files={
        "sites/s1/mces/m1/hostedClusters/c.yaml": SnapshotFile("x: 1\n", EXAMPLE_CHANGE),
        "specs/a.yaml": SnapshotFile("v2", EXAMPLE_CHANGE, ((OLD, "v1"),)),
    },
    directories=("sites/s2",),
)


async def test_its_tree_has_the_files_and_the_listed_folders() -> None:
    top = await REPO.tree(RepoPath("sites"))
    assert [(e.path.value, e.kind) for e in top] == [
        ("sites/s1", EntryKind.DIRECTORY),
        ("sites/s2", EntryKind.DIRECTORY),
    ]
    deep = [e.path.value for e in await REPO.tree(RepoPath("sites"), recursive=True)]
    assert "sites/s1/mces/m1/hostedClusters/c.yaml" in deep
    with pytest.raises(NotFoundError):
        await REPO.tree(RepoPath("policies"))


async def test_a_file_reads_with_its_own_last_change_and_its_older_versions() -> None:
    read = await REPO.read(RepoPath("specs/a.yaml"))
    assert (read.content, read.last_commit_id) == ("v2", EXAMPLE_CHANGE.id)
    assert (await REPO.read(RepoPath("specs/a.yaml"), ref=OLD.id)).content == "v1"
    assert await REPO.history(RepoPath("specs/a.yaml")) == [EXAMPLE_CHANGE, OLD]
    assert await REPO.last_change(RepoPath("specs/a.yaml")) == EXAMPLE_CHANGE
    with pytest.raises(NotFoundError):
        await REPO.read(RepoPath("specs/a.yaml"), ref="f" * 40)


async def test_it_has_no_merge_requests_commits_or_web_url() -> None:
    assert (await REPO.project()).web_url == ""
    assert await REPO.merge_requests(state=None) == []
    assert await REPO.commits(limit=5) == []
    assert await REPO.changed_since(RepoPath("specs/a.yaml"), EXAMPLE_CHANGE.id) is True
    with pytest.raises(NotFoundError):
        await REPO.commit("abc")
