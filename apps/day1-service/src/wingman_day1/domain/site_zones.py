"""A site's zones and an MCE's node types, from the day1 repo (ADR-0072's 2026-12-02 amendment).

Where the MCE's hub is not read (live status off, or the hub unreadable), no
repo keeps its InfraEnvs: they live on the MCE. What the day1 repo shows is
enough for the create form's logical nodepool all the same:

- **A site's zones** (:func:`site_zones`): every site has the deployment's
  default zones (``DAY1_DEFAULT_ZONES``, the architecture's three AZs,
  ``az1,az2,az3``), and any other zone the repo shows on that site: its
  seeds' folders (``ocp4-<lc>-seed-<site>-<zone>-<id>``, one seed per zone),
  its KV clusters' files (``ocp4-<lc>-kv-<site>-<zone>-<id>``) and the
  zones of the convention InfraEnvs its cluster files name. A zone is the
  convention's ``az<n>``: anything else could not name an InfraEnv.
- **An MCE's node types** (:func:`repo_node_types`): those of the InfraEnvs
  its cluster files name. A node type of the convention is spread over the
  site's zones, each zone's InfraEnv the convention's ``<node type>-<zone>``;
  an unzoned InfraEnv (``c300-mtl``) gives its node type spread the same way,
  and is one more of its InfraEnvs, its zone ``None``, first (the user,
  2026-12-17); an InfraEnv off the convention is its own node type in one
  unnamed zone. None of them is ``confirmed``: nothing was seen on the MCE.

The repo shows zones a site has onboarded (a seed per zone, clusters on
them), not every zone it has: the lab's site has one seed, in ``az1``. So the
default zones are the floor and the repo adds to them; a deployment whose
sites have other zones sets its own (empty: the repo's alone).
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final

from wingman_core.domain.cluster_kinds import MceKind, mce_kind
from wingman_day1.domain.kind_names import describe_kv_cluster, describe_seed
from wingman_day1.domain.node_types import (
    NodeType,
    Zone,
    infra_env_name,
    is_zone,
    kubevirt_zone_problem,
    parse,
)

SETTING: Final = "DAY1_DEFAULT_ZONES"
"""The zones every site has when its MCEs are not read; the repo adds any other."""
DEFAULT_ZONES: Final = ("az1", "az2", "az3")
"""The architecture's three availability zones per site."""


@dataclass(frozen=True, slots=True)
class SiteZone:
    """A zone of a site, and what shows it: ``seed <name>``, ``KV cluster <name>``, ..."""

    zone: str
    seen_in: tuple[str, ...]


def parse_zones(text: str) -> tuple[str, ...]:
    """``az1, az2`` as ``("az1", "az2")``: comma-separated, blanks dropped."""
    return tuple(part.strip() for part in text.split(",") if part.strip())


def zones_problems(zones: Sequence[str]) -> list[str]:
    """Why ``zones`` cannot be the default zones; empty when they can (or are none)."""
    problems = [f"{z!r} is not a zone of the convention (az<n>)" for z in zones if not is_zone(z)]
    twice = sorted({z for z in zones if zones.count(z) > 1})
    return problems + [f"{z!r} is given twice" for z in twice]


def _natural(zone: str) -> tuple[object, ...]:
    return tuple(int(part) if part.isdigit() else part for part in re.split(r"(\d+)", zone))


def in_zone_order(zones: Iterable[str]) -> list[str]:
    """Zones in natural order: ``az2`` before ``az10``."""
    return sorted(zones, key=_natural)


def site_zones(
    site: str,
    *,
    hubs: Iterable[str],
    kv_clusters: Iterable[str],
    infra_envs: Iterable[str],
    defaults: Sequence[str],
    prefix: str = "",
) -> tuple[SiteZone, ...]:
    """The site's zones: the defaults and every zone its repo shows, in zone order.

    ``hubs`` are the site's MCE folders (its seeds among them), ``kv_clusters``
    its KV cluster files' stems, ``infra_envs`` the InfraEnvs its cluster
    files name; ``prefix`` is the network's site prefix, which the names may carry.
    """
    seen: dict[str, list[str]] = {}

    def add(zone: str | None, what: str) -> None:
        if zone is not None and is_zone(zone):
            seen.setdefault(zone, []).append(what)

    for hub in hubs:
        if mce_kind(hub) is MceKind.SEED:
            add(describe_seed(hub, site=site, prefix=prefix).zone, f"seed {hub}")
    for stem in kv_clusters:
        add(describe_kv_cluster(stem, site=site, prefix=prefix).zone, f"KV cluster {stem}")
    for name in sorted(set(infra_envs)):
        found = parse(name)
        add(found.zone if found else None, f"InfraEnv {name}")
    for zone in defaults:
        add(zone, SETTING)
    return tuple(SiteZone(z, tuple(seen[z])) for z in in_zone_order(seen))


def repo_node_types(infra_envs: Iterable[str], zones: Sequence[str]) -> tuple[NodeType, ...]:
    """The node types ``infra_envs`` make, each of the convention spread over ``zones``.

    Sorted by name, as the hub's. A convention InfraEnv's own zone is among
    ``zones`` when they are the site's (:func:`site_zones` reads it); without
    zones it is its one zone. An unzoned InfraEnv (``c300-mtl``) gives its node
    type, spread the same way, and is its zone ``None``, first; an unzoned
    KubeVirt one (``c300-kv32``) only its node type: no VM can be made for it.
    """
    own: set[str] = set()
    spread: dict[str, tuple[str, ...]] = {}
    for name in sorted(set(infra_envs)):
        found = parse(name)
        if found is None or (found.zone is None and not kubevirt_zone_problem(name)):
            own.add(name)
        if found is not None and not spread.get(found.node_type):
            spread[found.node_type] = tuple(zones) or ((found.zone,) if found.zone else ())
    return tuple(
        NodeType(
            name,
            (
                *((Zone(None, name, confirmed=False),) if name in own else ()),
                *(Zone(z, infra_env_name(name, z), confirmed=False) for z in spread.get(name, ())),
            ),
        )
        for name in sorted(own | spread.keys())
    )
