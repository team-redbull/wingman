"""One imported network as the read routes see it (ADR-0081): its copy, and the use cases over it.

The clusters, sites and flavors are this network's own use cases reading
the copy's files (the composition root builds them over a read-only
repository), so ``seen``, ``shown`` and every answer's shape are the local
ones. Drift, day2's add-ons and the policies' status are the answers the
sender measured, carried as they were.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field

from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.network import NetworkService
from wingman_day1.application.scale import ScaleService
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain.handoff.content import ClusterItem, ClusterKey, NetworkCopy, PolicyItem
from wingman_day1.domain.paths import ClusterRef


@dataclass(frozen=True, slots=True)
class NetworkView:
    """The copy held of ``network`` and the read use cases over it."""

    network: str
    copy: NetworkCopy
    clusters: ClusterService
    sites: SiteCatalog
    specs: SpecCatalog
    network_reads: NetworkService
    """A cluster's VLAN and segment from its file; segments-manager is this network's."""
    sizes: ScaleService
    """A cluster's NodePools and their sizes from its file; its Scale runs stay in its network."""
    _by_key: Mapping[ClusterKey, ClusterItem] = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        """Index the clusters by ``(site, mce, name)``."""
        object.__setattr__(self, "_by_key", {c.key: c for c in self.copy.clusters})  # frozen

    def cluster(self, ref: ClusterRef) -> ClusterItem | None:
        """The cluster's item in the copy, with its carried drift and add-ons."""
        return self._by_key.get((ref.site, ref.mce, ref.name))

    @property
    def drifts(self) -> list[tuple[ClusterRef, Mapping[str, object]]]:
        """Each cluster's carried drift answer, in the tree's order."""
        found = [
            (ClusterRef(c.site, c.mce, c.name), c.drift)
            for c in self.copy.clusters
            if c.drift is not None
        ]
        return sorted(found, key=lambda pair: (pair[0].site, pair[0].mce, pair[0].name))

    @property
    def policies(self) -> list[PolicyItem]:
        """Each policy, by name."""
        return sorted(self.copy.policies, key=lambda p: p.name)
