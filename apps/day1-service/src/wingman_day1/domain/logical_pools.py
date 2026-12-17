"""A file's NodePools as logical nodepools: by its flavor's names, else by node type and suffix.

ADR-0072: a logical nodepool a customer creates is one physical NodePool per
zone of its node type, every one with the same config. The cluster file has
no key for the group (it is the hostedclusters-setup chart's values file):
the group is read from the NodePools' names alone. Entries whose InfraEnvs
are one node type (``node_types.node_type_of``) and whose names carry the
same suffix (``<InfraEnv>[-<suffix>]``, ADR-0071; a derived name has none)
are one logical nodepool, in the order the first of each appears. An entry
named off the rule, or that names no InfraEnv, is a logical nodepool alone.

A NodePool on an InfraEnv off the convention with a zone of its own (the zone
its Agent selector takes, ``matchAgentLabels``, else its ``nodeLabels``' zone,
ADR-0073) is named ``<InfraEnv>-<zone>[-<suffix>]``: its suffix is what follows
the zone, so one InfraEnv's zones with one suffix are one logical nodepool.
They never group with a NodePool of that InfraEnv that has no zone (it takes
Agents of every zone).

A flavor's positions (``nodepools[0]``) are logical: :func:`flavor_positions`
maps each to the file entries it means. ADR-0075: a flavor's logical nodepool
is recognised by its **name** (the flavor nodepool's ``name_suffix``, the empty
name for one saved before names were required): its NodePools are the file's
entries named ``<InfraEnv>-<name>`` (``<InfraEnv>`` for the empty name), of
any node type and any number (:func:`by_name`). A flavor nodepool with no
NodePools there (every row at 0, ADR-0075 point 5) means none. Only a file
whose every entry is named by the rule after one of the flavor's names is
read so; any other (a derived name, an older name, a NodePool of no flavor
nodepool, names a flavor gives twice) keeps the reading by position below. A
cluster created before logical nodepools from a flavor that preset one
InfraEnv per position (``r760-mtl-az1`` at 0, ``-az2`` at 1) has fewer groups
than the flavor has nodepools: its positions stay one entry each, as before.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import cast

from wingman_day1.domain.node_types import ZONE_LABEL, node_type_of, parse
from wingman_day1.domain.nodepool_names import FILE_KEY, follows_rule, infra_env_of
from wingman_day1.domain.zone_selectors import selector_zone, zone_base


@dataclass(frozen=True, slots=True)
class LogicalPool:
    """Some of a file's ``nodepool[]`` entries, by position: one node type and suffix."""

    node_type: str | None
    """``None`` for an entry that is a group alone (named off the rule, or no InfraEnv)."""
    suffix: str
    indexes: tuple[int, ...]


def own_zone(entry: Mapping[str, object]) -> str | None:
    """The zone of an entry on an InfraEnv off the convention: its selector's, else its label's."""
    infra_env = infra_env_of(entry)
    if infra_env is None or parse(infra_env) is not None:
        return None
    labels = entry.get("nodeLabels")
    label = (
        cast("Mapping[str, object]", labels).get(ZONE_LABEL)
        if isinstance(labels, Mapping)
        else None
    )
    return selector_zone(entry) or (label if isinstance(label, str) and label else None)


def _base(entry: Mapping[str, object], infra_env: str) -> str:
    """What the entry's name starts with: ``<InfraEnv>-<zone>`` when it carries its zone."""
    zone, name = own_zone(entry), entry.get(FILE_KEY)
    base = zone_base(infra_env, zone)
    return base if zone and isinstance(name, str) and follows_rule(name, base) else infra_env


def logical_key(entry: Mapping[str, object]) -> tuple[str, str] | None:
    """``(node type, suffix)`` of a file entry; ``None`` when it groups with no other."""
    infra_env = infra_env_of(entry)
    if infra_env is None:
        return None
    name, base = entry.get(FILE_KEY), _base(entry, infra_env)
    if not name or name == base:
        return node_type_of(infra_env), ""
    if not follows_rule(str(name), base):
        return None
    return node_type_of(infra_env), str(name)[len(base) + 1 :]


def _group_key(entry: object) -> tuple[str, str, bool] | None:
    """:func:`logical_key`, and whether the name carries a zone of a shared InfraEnv."""
    if not isinstance(entry, Mapping):
        return None
    pool = cast("Mapping[str, object]", entry)
    key, infra_env = logical_key(pool), infra_env_of(pool)
    return None if key is None or infra_env is None else (*key, _base(pool, infra_env) != infra_env)


def logical_pools(entries: Sequence[object]) -> tuple[LogicalPool, ...]:
    """The file's ``nodepool[]`` entries grouped, in the order each group first appears."""
    groups: list[tuple[tuple[str, str, bool] | None, list[int]]] = []
    for index, entry in enumerate(entries):
        key = _group_key(entry)
        found = next((g for g in groups if key is not None and g[0] == key), None)
        if found is None:
            groups.append((key, [index]))
        else:
            found[1].append(index)
    return tuple(
        LogicalPool(key[0] if key else None, key[1] if key else "", tuple(indexes))
        for key, indexes in groups
    )


def name_of(entry: Mapping[str, object]) -> str | None:
    """The logical nodepool a file entry's written name says it is of (ADR-0075).

    What follows ``<InfraEnv>-`` (or ``<InfraEnv>-<zone>-`` on a shared
    InfraEnv, ADR-0073), ``""`` for a name that is the InfraEnv alone;
    ``None`` for an entry that names none: no written ``name`` (the chart
    derives ``<clusterName>-<InfraEnv>``), a name off the rule, no InfraEnv.
    """
    infra_env, name = infra_env_of(entry), entry.get(FILE_KEY)
    if infra_env is None or not isinstance(name, str) or not name:
        return None
    base = _base(entry, infra_env)
    if name == base:
        return ""
    return name[len(base) + 1 :] if follows_rule(name, base) else None


def by_name(
    entries: Sequence[object], names: Sequence[str | None]
) -> dict[int, tuple[int, ...]] | None:
    """Each flavor position's file entries by its logical nodepool's name (ADR-0075).

    ``names`` are the flavor's nodepools' names in order (``None`` for an
    unnamed one, read as the empty name). Every position is in the answer,
    one with no NodePools as ``()``. ``None`` when the file is not read by
    name: names given twice, no entry, or an entry that is not named
    ``<InfraEnv>[-<name>]`` for one of ``names``.
    """
    wanted = [name or "" for name in names]
    if not entries or len(set(wanted)) != len(wanted):
        return None
    position = {name: i for i, name in enumerate(wanted)}
    found: dict[int, list[int]] = {i: [] for i in range(len(wanted))}
    for index, entry in enumerate(entries):
        name = name_of(cast("Mapping[str, object]", entry)) if isinstance(entry, Mapping) else None
        if name is None or name not in position:
            return None
        found[position[name]].append(index)
    return {i: tuple(indexes) for i, indexes in found.items()}


def flavor_positions(
    entries: Sequence[object], flavor: Sequence[str | None] | int | None
) -> dict[int, tuple[int, ...]]:
    """Which file entries each of a flavor's ``nodepools`` positions means.

    ``flavor`` is its nodepools' names (``ClusterSpec.nodepool_names``), or
    only how many it has. By name (:func:`by_name`) when the file reads so:
    every position is then in the answer, one with no NodePools as ``()``.
    Else by position: the ``i``-th logical nodepool's entries while the file
    has at least as many groups as the flavor has nodepools; else (a cluster
    made before logical nodepools, or the flavor unknown) the ``i``-th entry
    alone, and a position past the file's entries is not in the answer.
    """
    if flavor is not None and not isinstance(flavor, int):
        found = by_name(entries, flavor)
        if found is not None:
            return found
    nodepools = flavor if flavor is None or isinstance(flavor, int) else len(flavor)
    groups = logical_pools(entries)
    if nodepools is not None and len(groups) >= nodepools:
        return {i: group.indexes for i, group in enumerate(groups)}
    return {i: (i,) for i in range(len(entries))}
