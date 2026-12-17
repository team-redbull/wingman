"""The add-ons a cluster's flavor lists, at the version the cluster is on (ADR-0075, point 9).

A flavor's add-ons stay on its clusters: day2 asks this before it removes an
add-on from a hosted cluster, and refuses to remove one listed here. The
cluster is measured against the flavor version its header names
(``# specVersion``), read from the specs repo's history as drift reads it
(ADR-0044), never against the newest. A cluster whose header names no flavor
has none. A flavor whose version cannot be read leaves the add-ons unknown
(``addons`` is ``None``, with the reason), never "none" (ADR-0004): day2 then
refuses the removal, since it cannot tell.
"""

from __future__ import annotations

from dataclasses import dataclass

from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain.addons import RequestedAddon
from wingman_day1.domain.paths import ClusterRef


@dataclass(frozen=True, slots=True)
class FlavorAddons:
    """What a cluster's flavor lists, as ``team/name`` with the flavor's version of each."""

    ref: ClusterRef
    flavor: str | None = None
    """The flavor the file's header names; ``None``: the cluster follows no flavor."""
    version: str | None = None
    """The flavor version the header names."""
    addons: tuple[RequestedAddon, ...] | None = ()
    """``None`` when the flavor's add-ons cannot be read (``error`` says why)."""
    error: str | None = None


async def flavor_addons(
    clusters: ClusterService, specs: SpecCatalog, ref: ClusterRef
) -> FlavorAddons:
    """The add-ons the flavor of ``ref`` lists at the version its header names."""
    provenance = (await clusters.get(ref)).provenance
    name = provenance.spec_name
    if not name:
        return FlavorAddons(ref)
    version = provenance.spec_version
    if version is None:
        return FlavorAddons(
            ref,
            name,
            addons=None,
            error=f"the header names flavor {name!r} but no version of it, so the add-ons it "
            "lists are unknown; a sync records the newest",
        )
    spec = await specs.at_version(name, version)
    if spec is None:
        return FlavorAddons(
            ref,
            name,
            version,
            addons=None,
            error=f"flavor {name!r} v{version} is neither in the specs repo nor in its file's "
            "history, so the add-ons it lists are unknown",
        )
    listed = tuple(RequestedAddon(a.team, a.name, a.version) for a in spec.spec.day2.addons)
    return FlavorAddons(ref, name, version, listed)
