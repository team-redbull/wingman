"""A logical nodepool at create: node types, one config, a NodePool per row (ADR-0072, 0075).

The user (2026-11-27): "the person should select and be given 3 different
nodepools, 1 for each zone, where each one contains the same config exactly
... Each logical nodepool I am giving the customer is behind the scenes 3
physical nodepools." A create's ``nodepools[i]`` may therefore be **logical**:

- ``node_type``: the node type (``r760-mtl``), a flavor's preset or the
  person's pick;
- ``zones``: ``[{infra_env, replicas}]``, one entry (a **row**) per zone of
  each node type it uses on the MCE (``r760-mtl-az1``, ...; ADR-0075: a
  logical nodepool may span node types, ``c200-mtl-az1`` beside
  ``c203-mtl-az1``), each with its own replicas; a row without ``replicas``
  takes the nodepool's.

Everything else in the nodepool (configs, node labels, tuning profiles, the
scale-down policy, the name suffix) is its one config. :func:`spread` turns
each logical nodepool into one **physical** nodepool per row, in row order,
each with that config, ``infra_env`` its row's and its own replicas, before
the render: the template and the cluster file see physical nodepools only,
and no new key is written. **A row at 0 writes no NodePool** (ADR-0075 point
5, which replaces ADR-0072's "every zone even at 0"), the node type's
unzoned InfraEnv's row (``c300-mtl``, its zone ``None``; ADR-0072's
2026-12-17 amendment) included: raising it later adds its NodePool in Edit
cluster. A logical nodepool may be 0 in every row (it writes none); the
cluster needs one node at least in all.

A node type off the convention (an InfraEnv named per hardware type) may be
split by its Agents' zone labels (``DAY1_ZONE_LABEL_SPLIT``, ADR-0073): its
zones all name that one InfraEnv and each gives its ``zone``, and its physical
nodepool selects the zone's Agents (``zone_selectors``).

The positions a flavor's locks name are the logical ones. A flavor sets no
replicas (ADR-0040's 2026-12-03 amendment): each zone's are the person's, a
flavor's older preset only the form's starting number. A nodepool without
``zones`` is physical, as before, and writes nothing at 0 either. A flavor
may preset ``node_type`` (its first node type, a pre-fill, ADR-0075 point 3),
never ``zones`` (it knows no MCE): :func:`flavor_problems`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final, cast

from wingman_day1.domain.names import dns_label_problems
from wingman_day1.domain.node_types import node_type_of
from wingman_day1.domain.zone_selectors import INPUT as SELECTOR
from wingman_day1.domain.zone_selectors import ZONE, selector

NODE_TYPE_INPUT: Final = "node_type"
"""A nodepool's node type: a flavor's preset, or what the person picked. Never rendered."""
ZONES_INPUT: Final = "zones"
"""A logical nodepool's zones, ``[{infra_env, replicas}]``. Never rendered: :func:`spread`."""
INFRA_ENV: Final = "infra_env"
REPLICAS: Final = "replicas"
OTHER_INFRA_ENVS: Final = "additional_infra_envs"
_FORM_ONLY: Final = frozenset({NODE_TYPE_INPUT, ZONES_INPUT})


def _pools(inputs: Mapping[str, object]) -> list[tuple[int, Mapping[str, object]]]:
    raw = inputs.get("nodepools")
    if not isinstance(raw, (list, tuple)):
        return []
    items = cast("Sequence[object]", raw)
    return [
        (i, cast("Mapping[str, object]", p)) for i, p in enumerate(items) if isinstance(p, Mapping)
    ]


def _zones(pool: Mapping[str, object]) -> list[object] | None:
    """The nodepool's ``zones`` as sent; ``None`` when it is physical (no ``zones``)."""
    zones = pool.get(ZONES_INPUT)
    if zones is None:
        return None
    return list(cast("Sequence[object]", zones)) if isinstance(zones, (list, tuple)) else [zones]


def zone_infra_envs(pool: Mapping[str, object]) -> list[str] | None:
    """A logical nodepool's zones' InfraEnvs, in order; ``None`` for a physical one."""
    found = zone_entries(pool)
    return None if found is None else [infra_env for infra_env, _ in found]


def zone_entries(pool: Mapping[str, object]) -> list[tuple[str, str | None]] | None:
    """A logical nodepool's zones as ``(InfraEnv, zone by Agent label)``; ``None`` when physical.

    The zone is ``None`` for a zone that is its own InfraEnv (the convention's).
    """
    zones = _zones(pool)
    if zones is None:
        return None
    found: list[tuple[str, str | None]] = []
    for item in zones:
        zone = cast("Mapping[str, object]", item) if isinstance(item, Mapping) else {}
        name, label = zone.get(INFRA_ENV), zone.get(ZONE)
        if isinstance(name, str) and name:
            found.append((name, label if isinstance(label, str) and label else None))
    return found


def _whole(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def zone_replicas(pool: Mapping[str, object]) -> list[int | None] | None:
    """Each zone's replicas, the nodepool's where a zone gives none; ``None`` when physical."""
    zones = _zones(pool)
    if zones is None:
        return None
    own = _whole(pool.get(REPLICAS))
    found: list[int | None] = []
    for zone in zones:
        given = (
            cast("Mapping[str, object]", zone).get(REPLICAS) if isinstance(zone, Mapping) else None
        )
        found.append(own if given is None else _whole(given))
    return found


def _zone_problems(where: str, index: int, zone: object) -> list[str]:
    at = f"{where}.{ZONES_INPUT}[{index}]"
    if not isinstance(zone, Mapping):
        return [f"{at}: must be a mapping with infra_env and replicas"]
    entry = cast("Mapping[str, object]", zone)
    extra = sorted(str(k) for k in entry if k not in {INFRA_ENV, REPLICAS, ZONE})
    problems = [
        f"{at}: has {', '.join(extra)}; a zone gives only infra_env, replicas and its zone"
    ] * bool(extra)
    infra_env = entry.get(INFRA_ENV)
    if not isinstance(infra_env, str) or not infra_env:
        problems.append(f"{at}.{INFRA_ENV}: the zone's InfraEnv is required")
    else:
        problems += [
            f"{at}.{INFRA_ENV}: {p}" for p in dns_label_problems(infra_env, what="InfraEnv")
        ]
    replicas = entry.get(REPLICAS)
    if replicas is not None and (_whole(replicas) is None or cast("int", _whole(replicas)) < 0):
        problems.append(f"{at}.{REPLICAS}: must be a whole number of at least 0")
    return problems


def _logical_problems(where: str, pool: Mapping[str, object], zones: list[object]) -> list[str]:
    entries = zone_entries(pool) or []
    names = [name for name, _ in entries]
    problems: list[str] = []
    if not zones:
        problems.append(f"{where}.{ZONES_INPUT}: a nodepool spread over zones needs one at least")
    if pool.get(INFRA_ENV):
        problems.append(
            f"{where}.{INFRA_ENV}: a nodepool spread over zones names each zone's InfraEnv in "
            f"{ZONES_INPUT}, not {INFRA_ENV}"
        )
    if pool.get(OTHER_INFRA_ENVS):
        problems.append(
            f"{where}.{OTHER_INFRA_ENVS}: a nodepool spread over zones draws from its zones only"
        )
    for i, zone in enumerate(zones):
        problems += _zone_problems(where, i, zone)
    twice = sorted({n for n, z in entries if z is None and names.count(n) > 1})
    if twice:
        problems.append(f"{where}.{ZONES_INPUT}: {', '.join(twice)} listed twice")
    return problems


def _nodes(pool: Mapping[str, object]) -> int | None:
    """How many nodes a nodepool asks for; ``None`` when not all of it is a whole number.

    A physical nodepool without ``replicas`` gets the template's, so it is not 0.
    """
    counts = zone_replicas(pool)
    if counts is None:
        given = pool.get(REPLICAS)
        return 1 if given is None else _whole(given)
    if not counts or any(c is None for c in counts):
        return None  # its own problem (no zone, a bad count)
    return sum(cast("list[int]", counts))


def cluster_problems(inputs: Mapping[str, object]) -> list[str]:
    """Why the create asks for no node at all: every nodepool, every row, at 0 (ADR-0075)."""
    found = [_nodes(pool) for _, pool in _pools(inputs)]
    if found and all(n == 0 for n in found):
        return [
            "nodepools: every nodepool is at 0 nodes; a row at 0 writes no NodePool, and a "
            "cluster needs one node at least"
        ]
    return []


def input_problems(inputs: Mapping[str, object]) -> list[str]:
    """Why a create's nodepools' node types and zones may not be used; empty when they may.

    A logical nodepool's rows are InfraEnvs of one or more node types, each
    once, with whole replicas of at least 0 (ADR-0075: a logical nodepool may
    be 0 in every row, the cluster needs one node in all); it names no
    ``infra_env`` of its own and draws from no other InfraEnvs. A physical
    one may give ``node_type`` only as its ``infra_env``'s.
    """
    problems: list[str] = cluster_problems(inputs)
    for index, pool in _pools(inputs):
        where = f"nodepools[{index}]"
        zones = _zones(pool)
        if zones is not None:
            problems += _logical_problems(where, pool, zones)
            continue
        node_type, infra_env = pool.get(NODE_TYPE_INPUT), pool.get(INFRA_ENV)
        if not node_type:
            continue
        if not isinstance(infra_env, str) or not infra_env:
            problems.append(
                f"{where}.{ZONES_INPUT}: node type {node_type} needs its zones, one InfraEnv each "
                f"({ZONES_INPUT}: [{{infra_env, replicas}}])"
            )
        elif node_type_of(infra_env) != node_type:
            problems.append(
                f"{where}.{INFRA_ENV}: {infra_env} is node type {node_type_of(infra_env)}, "
                f"not {node_type}"
            )
    return problems


def spread(inputs: Mapping[str, object]) -> dict[str, object]:
    """The render's inputs: each logical nodepool as one physical nodepool per row, in order.

    Each gets the nodepool's config as it is, its row's ``infra_env``, its
    row's replicas (the nodepool's where the row gives none) and, for a zone
    by Agent label, the selector of its zone (``match_agent_labels``);
    ``node_type`` and ``zones`` are dropped, and a physical nodepool loses
    only ``node_type``. A row at 0 (an unzoned InfraEnv's too), and a
    physical nodepool at 0, write nothing: no empty NodePool (ADR-0075).
    """
    raw = inputs.get("nodepools")
    if not isinstance(raw, (list, tuple)):
        return dict(inputs)
    out: list[object] = []
    for item in cast("Sequence[object]", raw):
        if not isinstance(item, Mapping):
            out.append(item)
            continue
        pool = cast("Mapping[str, object]", item)
        config = {k: v for k, v in pool.items() if k not in _FORM_ONLY}
        zones = _zones(pool)
        if zones is None:
            if _whole(pool.get(REPLICAS)) != 0:
                out.append(config)
            continue
        for zone, replicas in zip(zones, zone_replicas(pool) or [], strict=True):
            if replicas == 0:
                continue  # no empty NodePool (ADR-0075)
            infra_env = (
                cast("Mapping[str, object]", zone).get(INFRA_ENV)
                if isinstance(zone, Mapping)
                else None
            )
            physical = {**config, INFRA_ENV: infra_env}
            label = (
                cast("Mapping[str, object]", zone).get(ZONE) if isinstance(zone, Mapping) else None
            )
            if isinstance(label, str) and label:
                physical[SELECTOR] = selector(label)  # its zone's Agents (ADR-0073)
            if replicas is not None:
                physical[REPLICAS] = replicas
            out.append(physical)
    return {**inputs, "nodepools": out}


def flavor_problems(values: Mapping[str, object]) -> list[str]:
    """Why a flavor's nodepools' node types may not be saved; empty when they may.

    A flavor presets a node type, a DNS label without a zone of the
    convention's (``r760-mtl``, not ``r760-mtl-az1``), and never ``zones``,
    which are the MCE's; with a node type it presets no ``infra_env``.
    """
    problems: list[str] = []
    for index, pool in _pools(values):
        where = f"nodepools[{index}]"
        if ZONES_INPUT in pool:
            problems.append(
                f"{where}.{ZONES_INPUT}: a flavor presets the node type; its zones are the MCE's, "
                "given at create"
            )
        node_type = pool.get(NODE_TYPE_INPUT)
        if node_type is None or node_type == "":
            continue
        if not isinstance(node_type, str):
            problems.append(f"{where}.{NODE_TYPE_INPUT}: must be text")
            continue
        found = dns_label_problems(node_type, what="node type")
        problems += [f"{where}.{NODE_TYPE_INPUT}: {p}" for p in found]
        if not found and node_type_of(node_type) != node_type:
            problems.append(
                f"{where}.{NODE_TYPE_INPUT}: {node_type} is an InfraEnv, node type "
                f"{node_type_of(node_type)} in one zone; preset the node type"
            )
        if pool.get(INFRA_ENV):
            problems.append(
                f"{where}.{INFRA_ENV}: a nodepool presets a node type or an InfraEnv, not both"
            )
    return problems
