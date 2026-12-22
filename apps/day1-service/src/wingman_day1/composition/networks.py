"""Other networks (ADR-0081): an imported copy's read-only use cases, and the import loop.

A copy becomes two read-only repositories, the sender's day1 and specs
repos as far as the export carried them, read by this network's own use
cases: an imported cluster is described by exactly the code that describes a
local one. Only the paths this network expects are taken from a copy: each
cluster at its ``(site, mce, name)``, each policy and flavor by its name,
the specs' template, each listed MCE's ``values.yaml`` and ``version.yaml``,
and the files in its ``hostedClusters/`` that are no cluster; any other path
a sender sends is dropped.
"""

from __future__ import annotations

import asyncio
import datetime as dt
from collections.abc import Callable

from wingman_core.domain.errors import InvalidRepoPathError
from wingman_core.domain.git import RepoPath
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.network import NetworkService
from wingman_day1.application.network_export import DAY1_REPO, SPECS_REPO
from wingman_day1.application.network_imports import Imported, NetworkImports
from wingman_day1.application.network_view import NetworkView
from wingman_day1.application.scale import ScaleService
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain import paths
from wingman_day1.domain.handoff.content import FileDoc, NetworkCopy
from wingman_day1.domain.handoff.sources import ImportSource
from wingman_day1.domain.names import HostedClusterNaming
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.infrastructure.networks.read_only import ReadOnlyNetwork, ReadOnlyScale
from wingman_day1.infrastructure.networks.snapshot_repo import (
    SnapshotFile,
    SnapshotRepository,
    version_commit,
)
from wingman_day1.network_settings import NetworkSettings
from wingman_day1.ports.networks import SeriesReader


def _file(doc: FileDoc) -> SnapshotFile:
    return SnapshotFile(doc.text, doc.last_change)


def _is_stray(path: str, mces: set[tuple[str, str]]) -> bool:
    """Whether ``path`` is a file in a listed MCE's ``hostedClusters/`` that is no cluster.

    One that names a cluster is not taken: a cluster comes with its own item
    or not at all.
    """
    try:
        entry = paths.parse_hosted_clusters_path(RepoPath(path))
    except InvalidRepoPathError:
        return False
    return entry is not None and entry.cluster is None and (entry.site, entry.mce) in mces


def _day1_repo(network: str, copy: NetworkCopy) -> SnapshotRepository:
    files = {str(ClusterRef(c.site, c.mce, c.name).path): _file(c.file) for c in copy.clusters}
    files |= {str(paths.policy_file(p.name)): _file(p.file) for p in copy.policies}
    mces = {(s, m) for s, m in copy.sites if m}
    layers = {str(layer(*m)) for m in mces for layer in (paths.mce_values, paths.mce_version)}
    files |= {
        f.file.path: _file(f.file)
        for f in copy.files
        if f.repo == DAY1_REPO and (f.file.path in layers or _is_stray(f.file.path, mces))
    }
    folders = {f"sites/{s}" for s, _ in copy.sites}
    folders |= {f"sites/{s}/mces/{m}" for s, m in mces}
    return SnapshotRepository(name=f"{network}/day1", files=files, directories=folders)


def _specs_repo(network: str, copy: NetworkCopy, *, specs_root: str) -> SnapshotRepository:
    files: dict[str, SnapshotFile] = {}
    for flavor in copy.flavors:
        path = str(paths.spec_file(specs_root, flavor.name))
        versions = tuple(
            (version_commit(path, version, flavor.file.last_change), text)
            for version, text in sorted(flavor.versions.items(), reverse=True)
        )
        files[path] = SnapshotFile(flavor.file.text, flavor.file.last_change, versions)
    template = str(paths.TEMPLATE_FILE)
    for f in copy.files:
        if f.repo == SPECS_REPO and f.file.path == template:
            files[template] = _file(f.file)
    return SnapshotRepository(name=f"{network}/specs", files=files, directories=(specs_root,))


def network_view(network: str, copy: NetworkCopy, *, specs_root: str) -> NetworkView:
    """The read-only use cases over ``copy``: every writer they hold refuses."""
    day1 = _day1_repo(network, copy)
    specs_repo = _specs_repo(network, copy, specs_root=specs_root)
    refuse = ReadOnlyNetwork(network)
    sites = SiteCatalog(day1, site_prefix=copy.site_prefix)
    machine_configs = MachineConfigService(day1, specs_repo)
    specs = SpecCatalog(specs_repo, refuse, machine_configs, specs_root=specs_root)
    clusters = ClusterService(
        day1,
        sites,
        specs,
        refuse,
        machine_configs,
        naming=HostedClusterNaming(copy.strip_prefix, site_prefix=copy.site_prefix),
        provision=refuse,
    )
    return NetworkView(
        network=network,
        copy=copy,
        clusters=clusters,
        sites=sites,
        specs=specs,
        network_reads=NetworkService(clusters, None),
        sizes=ScaleService(ReadOnlyScale(network), clusters),
    )


def _observe(metrics: WingmanMetrics) -> Callable[[Imported], None]:
    def observe(imported: Imported) -> None:
        status = imported.status
        copy = imported.view.copy if imported.view else None
        metrics.observe_network_import(
            status.network,
            ok=status.ok,
            clusters=len(copy.clusters) if copy else 0,
            last_success=status.last_success_at,
            generated=copy.generated_at if copy else None,
        )

    return observe


def network_imports(
    settings: NetworkSettings,
    *,
    specs_root: str,
    reader_for: Callable[[ImportSource], SeriesReader],
    metrics: WingmanMetrics,
    clock: Clock = system_clock,
) -> NetworkImports:
    """The imports ``NETWORK_IMPORTS`` lists (none: an empty list, and this network's name)."""
    return NetworkImports(
        settings.sources(),
        name=settings.network_name,
        reader_for=reader_for,
        view_of=lambda network, copy: network_view(network, copy, specs_root=specs_root),
        stale_after=dt.timedelta(seconds=settings.network_import_stale_after_seconds),
        clock=clock,
        observe=_observe(metrics),
    )


def start_imports(imports: NetworkImports, *, every: float) -> asyncio.Task[None] | None:
    """Import now, then every ``every`` seconds until cancelled; ``None`` with none configured."""
    if not imports.all():
        return None

    async def loop() -> None:
        while True:
            await imports.run()
            await asyncio.sleep(every)

    return asyncio.create_task(loop(), name="day1-network-imports")
