"""A flavor cluster's edit against its flavor's logical nodepools (ADR-0075, point 1a).

Edit cluster and the edit of a pending merge request both propose a person's
text of an existing cluster file. On a flavor cluster (its header names a
flavor) a NodePool the text adds must be of one of the flavor's logical
nodepools, at the version the cluster is on (else the flavor's current
version): ``flavor_nodepools.edit_problems``. A cluster without a flavor,
or whose flavor is gone or unreadable, is its own.
"""

from __future__ import annotations

from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain.cluster_file import load_values
from wingman_day1.domain.cluster_header import read_provenance
from wingman_day1.domain.errors import InvalidSpecError, ResourceNotFoundError
from wingman_day1.domain.flavor_nodepools import edit_problems
from wingman_day1.domain.specs import ClusterSpec


async def _flavor_of(specs: SpecCatalog, current: str) -> ClusterSpec | None:
    provenance = read_provenance(current)
    if provenance.spec_name is None:
        return None
    try:
        version = provenance.spec_version
        found = None if version is None else await specs.at_version(provenance.spec_name, version)
        return found if found is not None else await specs.get(provenance.spec_name)
    except (ResourceNotFoundError, InvalidSpecError):
        return None


async def logical_nodepool_problems(
    specs: SpecCatalog, current: str, edited: str, *, cluster_name: str | None = None
) -> list[str]:
    """Why ``edited`` adds a NodePool of no logical nodepool of its flavor (both parse)."""
    spec = await _flavor_of(specs, current)
    if spec is None:
        return []
    return edit_problems(
        load_values(current),
        load_values(edited),
        spec.nodepool_names(),
        flavor=spec.metadata.name,
        cluster_name=cluster_name,
    )
