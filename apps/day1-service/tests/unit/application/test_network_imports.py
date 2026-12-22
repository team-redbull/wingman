"""Importing another network into memory (ADR-0081): a gap or a glitch never replaces good data."""

from __future__ import annotations

import datetime as dt
from dataclasses import replace

import pytest

from wingman_day1.application.network_export import DAY1_REPO
from wingman_day1.application.network_imports import Imported, NetworkImports
from wingman_day1.composition.networks import network_view
from wingman_day1.domain.errors import NetworkNotImportedError, ResourceNotFoundError
from wingman_day1.domain.handoff.content import FileDoc, FileItem
from wingman_day1.domain.handoff.families import Sample
from wingman_day1.domain.handoff.sources import ImportMode, ImportSource
from wingman_day1.infrastructure.fakes.network_series import (
    FakeSeriesReader,
    example_copy,
    samples_of,
)

SOURCE = ImportSource(network="network2", url="https://thanos.test", max_age_seconds=900)


class Clock:
    def __init__(self) -> None:
        self.now = dt.datetime(2026, 12, 21, 12, 0, tzinfo=dt.UTC)

    def __call__(self) -> dt.datetime:
        return self.now

    def tick(self, seconds: float) -> None:
        self.now += dt.timedelta(seconds=seconds)


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def reader() -> FakeSeriesReader:
    return FakeSeriesReader(samples_of(example_copy(generation=1_000)))


@pytest.fixture
def heard() -> list[Imported]:
    return []


@pytest.fixture
def imports(reader: FakeSeriesReader, clock: Clock, heard: list[Imported]) -> NetworkImports:
    return NetworkImports(
        [SOURCE],
        name="network1",
        reader_for=lambda _: reader,
        view_of=lambda network, copy: network_view(network, copy, specs_root="specs"),
        stale_after=dt.timedelta(minutes=30),
        clock=clock,
        observe=heard.append,
    )


async def test_a_first_import_holds_the_copy_and_its_clusters_read(
    imports: NetworkImports, reader: FakeSeriesReader
) -> None:
    with pytest.raises(NetworkNotImportedError, match="network2 is not imported yet"):
        imports.view("network2")
    done = await imports.import_one("network2")
    assert done.status.ok and done.status.generation == 1_000
    view = imports.view("network2")
    names = [c.ref.name for c in await view.clusters.clusters()]
    assert names == ["ocp4-prod-kv-site1-az1-a", "ocp4-prod-lark-site1"]
    assert reader.closes == 1


async def test_an_unknown_network_is_not_found(imports: NetworkImports) -> None:
    with pytest.raises(ResourceNotFoundError, match="'network9' is not one this install imports"):
        imports.view("network9")


async def test_a_read_error_keeps_the_copy_and_says_why(
    imports: NetworkImports, reader: FakeSeriesReader, clock: Clock
) -> None:
    await imports.import_one("network2")
    held = imports.view("network2")
    reader.fail("query info failed: ConnectError")
    clock.tick(300)
    after = await imports.import_one("network2")
    assert (after.status.ok, after.status.error) == (False, "query info failed: ConnectError")
    assert imports.view("network2") is held
    assert after.status.last_success_at == clock.now - dt.timedelta(seconds=300)
    assert reader.closes == 2


async def test_an_older_or_incomplete_export_keeps_the_copy(
    imports: NetworkImports, reader: FakeSeriesReader
) -> None:
    reader.serve(samples_of(example_copy(generation=2_000)))
    await imports.import_one("network2")
    reader.serve(samples_of(example_copy(generation=1_000)))
    older = await imports.import_one("network2")
    assert older.status.error and "older than the copy held" in older.status.error
    series = samples_of(example_copy(generation=3_000))
    series["cluster"] = series["cluster"][:1]
    reader.serve(series)
    partial = await imports.import_one("network2")
    assert partial.status.error and partial.status.error.startswith("incomplete")
    assert imports.view("network2").copy.generation == 2_000


async def test_an_empty_export_does_not_erase_the_copy(
    imports: NetworkImports, reader: FakeSeriesReader
) -> None:
    await imports.import_one("network2")
    reader.serve(samples_of(example_copy(generation=2_000, clusters=())))
    refused = await imports.import_one("network2")
    assert refused.status.error and "lists no clusters" in refused.status.error
    assert len(imports.view("network2").copy.clusters) == 2


async def test_an_export_that_stops_moving_goes_stale_by_this_networks_clock(
    imports: NetworkImports, clock: Clock
) -> None:
    await imports.import_one("network2")
    clock.tick(600)
    same = await imports.import_one("network2")
    assert same.status.ok, "the same generation within max_age is no news, not a failure"
    clock.tick(400)
    stuck = await imports.import_one("network2")
    assert stuck.status.error and "has not changed since" in stuck.status.error
    assert not stuck.status.stale(clock.now, imports.stale_after)
    clock.tick(1800)
    assert stuck.status.stale(clock.now, imports.stale_after)


def _built(at: dt.datetime) -> dict[str, list[Sample]]:
    return samples_of(example_copy(generation=int(at.timestamp() * 1000)))


async def test_a_carried_file_is_as_old_as_its_own_build(
    reader: FakeSeriesReader, clock: Clock
) -> None:
    """Reading the same file again is fine until the file is old; an old one still shows."""
    hour = ImportSource(
        network="network2", mode=ImportMode.FILE, file="/imports/network2", max_age_seconds=3600
    )
    imports = NetworkImports(
        [hour],
        name="network1",
        reader_for=lambda _: reader,
        view_of=lambda network, copy: network_view(network, copy, specs_root="specs"),
        stale_after=dt.timedelta(minutes=30),
        clock=clock,
    )
    reader.serve(_built(clock.now - dt.timedelta(minutes=50)))
    assert (await imports.import_one("network2")).status.ok
    clock.tick(600)
    assert (await imports.import_one("network2")).status.ok, "60 minutes is not over an hour"
    clock.tick(300)
    old = await imports.import_one("network2")
    assert old.status.error and "carry a newer one" in old.status.error
    assert len(imports.view("network2").copy.clusters) == 2

    reader.serve(_built(clock.now - dt.timedelta(minutes=5)))
    assert (await imports.import_one("network2")).status.ok

    # A restart with an old file: shown, and still said to be old
    clock.tick(7200)
    restarted = NetworkImports(
        [hour],
        name="network1",
        reader_for=lambda _: reader,
        view_of=lambda network, copy: network_view(network, copy, specs_root="specs"),
        stale_after=dt.timedelta(minutes=30),
        clock=clock,
    )
    first = await restarted.import_one("network2")
    assert not first.status.ok and first.status.stale(clock.now, restarted.stale_after)
    assert len(restarted.view("network2").copy.clusters) == 2


async def test_an_unexpected_error_is_recorded_not_raised(
    imports: NetworkImports, reader: FakeSeriesReader
) -> None:
    reader.serve({"info": [Sample({"format": "1"}, float("nan"))]})
    broken = await imports.import_one("network2")
    assert not broken.status.ok and broken.status.error


async def test_every_run_is_heard_for_the_metrics(
    imports: NetworkImports, heard: list[Imported]
) -> None:
    assert [h.status.network for h in heard] == ["network2"], "a series from the start"
    await imports.run()
    assert heard[-1].status.ok and heard[-1].view is not None


async def test_a_carried_cluster_keeps_its_last_good_document(
    imports: NetworkImports, reader: FakeSeriesReader
) -> None:
    await imports.import_one("network2")
    series = samples_of(example_copy(generation=2_000))
    series["cluster_document"] = [
        replace(s, labels={**s.labels, "data": "!!"}) if "kv" in s.labels["name"] else s
        for s in series["cluster_document"]
    ]
    reader.serve(series)
    done = await imports.import_one("network2")
    assert done.status.carried == ("cluster site1/ocp4-prod-mce-site1-a/ocp4-prod-kv-site1-az1-a",)
    assert len(imports.view("network2").copy.clusters) == 2


async def test_only_the_mces_files_this_network_expects_are_taken() -> None:
    mce = "sites/site1/mces/ocp4-prod-mce-site1-a"
    copy = example_copy(generation=1)
    assert ("site1", "ocp4-prod-mce-site1-a") in copy.sites
    sent = {
        f"{mce}/values.yaml": "mastertag: 4.18.1-x86_64\n",
        f"{mce}/version.yaml": "mastertag: 4.18.9-x86_64\n",
        f"{mce}/hostedClusters/.gitkeep": "",
        f"{mce}/hostedClusters/ocp4-prod-smuggled-site1.yaml": "owner: {}\n",
        f"{mce}/hostedClusters/../../../../policies/x": "",
        "sites/site1/mces/ocp4-prod-mce-other/hostedClusters/notes.txt": "",
        "upgrade/ladder.yaml": "",
    }
    files = tuple(FileItem(DAY1_REPO, FileDoc(path, text)) for path, text in sent.items())
    view = network_view("network2", replace(copy, files=files), specs_root="specs")
    found = {m.naming.name: m for m in await view.sites.mces()}["ocp4-prod-mce-site1-a"]
    assert (found.default_mastertag, found.hub_version) == ("4.18.1-x86_64", "4.18.9-x86_64")
    assert found.stray_files == (".gitkeep",)
    names = [c.ref.name for c in await view.clusters.clusters()]
    assert "ocp4-prod-smuggled-site1" not in names
    assert "ocp4-prod-mce-other" not in {m.naming.name for m in await view.sites.mces()}
