"""A zone's NodePool on a shared InfraEnv selects its Agents by zone label (ADR-0073).

The user (2026-12-02): "for each node type — which is InfraEnv for me — and
then inside it there are Agents with label by zone
(``topology.kubernetes.io/zone``)". Their InfraEnvs are one per hardware type
with no zone in the name (``hp-gen11-site1-64c``), so 3.73.0 gave such a node
type one NodePool. Asked how each zone's NodePool should get only its zone's
Agents, the user chose **the same InfraEnv and a zone label in the NodePool's
Agent selector**. With ``DAY1_ZONE_LABEL_SPLIT`` on:

- **The request**: a logical nodepool (``zone_inputs``) whose node type is an
  InfraEnv off the convention gives each zone as ``{infra_env: <that
  InfraEnv>, zone: <zone>, replicas}``; the zones are the ones its Agents
  carry, read on the MCE's hub (``agent_zones``).
- **The render**: :func:`zone_inputs.spread` gives each zone's physical
  nodepool the template input ``match_agent_labels:
  {topology.kubernetes.io/zone: <zone>}``, which the specs template writes as
  the entry's ``matchAgentLabels`` and the hostedclusters-setup chart (patch
  0003) renders into the NodePool's ``agentLabelSelector.matchLabels``, beside
  the InfraEnv's own label. The entry also labels its Nodes with the zone
  (``zone_labels``) and is named ``<InfraEnv>-<zone>[-<suffix>]``
  (``nodepool_names``), the zone always, so a node type's NodePools differ.
- **Guards**: the key is Wingman's (a request or a flavor never gives it), the
  setting must be on for a zone with a ``zone``, and the rendered file must
  hold each zone's selector (:func:`rendered_problems`), else the create is
  refused naming the upgrade guide. An edit never changes an existing
  NodePool's selector, and a NodePool an edit adds with one is named after
  its InfraEnv and zone (:func:`edit_problems`).

A convention InfraEnv (``r760-mtl-az1``) is never split: its name names its
zone; nor an unzoned one (``c300-mtl``): its servers can't be zoned, and its
Agents carry no zone label (the convention). herzi (v2.0.1) accepts a NodePool only
when its selector is exactly the InfraEnv label (plus its own claimed exclusion):
until it accepts the zone label beside it, it reports a split NodePool and
does not count its demand (the upgrade guide).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from typing import Final, cast

from wingman_day1.domain.node_types import ZONE_LABEL, is_unzoned, parse
from wingman_day1.domain.template import TemplateField

INPUT: Final = "match_agent_labels"
"""The template input of a physical nodepool: Agent labels its NodePool selects, the zone's."""
FILE_KEY: Final = "matchAgentLabels"
"""The cluster file's key the chart renders into ``agentLabelSelector.matchLabels``."""
ZONE: Final = "zone"
"""A logical nodepool's zone entry's zone, beside its ``infra_env`` and ``replicas``."""
SETTING: Final = "DAY1_ZONE_LABEL_SPLIT"
GUIDE: Final = "docs/upgrade/3.73-to-3.74.md"
_ZONE_VALUE = re.compile(r"[a-z0-9]([-a-z0-9]*[a-z0-9])?")
_MAX_ZONE: Final = 63


def _mapping(value: object) -> Mapping[str, object]:
    return cast("Mapping[str, object]", value) if isinstance(value, Mapping) else {}


def _pools(values: Mapping[str, object], key: str) -> list[tuple[int, Mapping[str, object]]]:
    raw = values.get(key)
    items = cast("Sequence[object]", raw) if isinstance(raw, (list, tuple)) else []
    return [(i, _mapping(p)) for i, p in enumerate(items) if isinstance(p, Mapping)]


def usable_zone(value: object) -> bool:
    """Whether a zone label's value can end a NodePool's name: lowercase, digits and ``-``."""
    return (
        isinstance(value, str)
        and len(value) <= _MAX_ZONE
        and _ZONE_VALUE.fullmatch(value) is not None
    )


def selector_zone(entry: Mapping[str, object], key: str = FILE_KEY) -> str | None:
    """The zone an entry's Agent selector (``matchAgentLabels``, or the input at ``key``) names."""
    zone = _mapping(entry.get(key)).get(ZONE_LABEL)
    return zone if isinstance(zone, str) and zone else None


def zone_base(infra_env: str, zone: str | None) -> str:
    """A zone's NodePool's name before its suffix: ``<InfraEnv>-<zone>``, or the InfraEnv alone."""
    return f"{infra_env}-{zone}" if zone else infra_env


def selector(zone: str) -> dict[str, str]:
    """The template input's value for a zone: its Agents carry ``topology.kubernetes.io/zone``."""
    return {ZONE_LABEL: zone}


def form_schema(schema: Sequence[TemplateField]) -> list[TemplateField]:
    """The form's schema without :data:`INPUT`: Wingman writes it from each zone."""
    return [
        replace(field, fields=tuple(f for f in field.fields if f.name != INPUT))
        if field.name == "nodepools"
        else field
        for field in schema
    ]


# ── A create's inputs ───────────────────────────────────────────────────────


def _zone_entries(pool: Mapping[str, object]) -> list[Mapping[str, object]]:
    zones = pool.get("zones")
    items = cast("Sequence[object]", zones) if isinstance(zones, (list, tuple)) else []
    return [_mapping(z) for z in items if isinstance(z, Mapping)]


def _split_problems(where: str, zones: list[Mapping[str, object]], *, enabled: bool) -> list[str]:
    """A logical nodepool's zones by ``zone``: one InfraEnv off the convention, each zone once."""
    given = [z for z in zones if ZONE in z]
    if not given:
        return []
    at = f"{where}.zones"
    if not enabled:
        return [
            f"{at}: a zone by Agent label needs {SETTING} (off here): a node type off the naming "
            "convention is one NodePool on its InfraEnv"
        ]
    problems: list[str] = []
    if len(given) != len(zones):
        problems.append(f"{at}: every zone gives its zone, or none does")
    for i, zone in enumerate(zones):
        value = zone.get(ZONE)
        if ZONE in zone and not usable_zone(value):
            problems.append(
                f"{at}[{i}].{ZONE}: {value!r} must be lowercase letters, digits and '-', starting "
                f"and ending with a letter or digit, at most {_MAX_ZONE}: it ends a NodePool's name"
            )
    infra_envs = {z.get("infra_env") for z in zones}
    if len(infra_envs) > 1:
        problems.append(f"{at}: zones by Agent label share their one InfraEnv")
    named = next((e for e in infra_envs if isinstance(e, str) and parse(e) is not None), None)
    if named is not None:
        why = "has no zone (its servers can't be zoned)" if is_unzoned(named) else "names its zone"
        problems.append(
            f"{at}: {named} {why}; a zone label splits only an InfraEnv off the naming convention"
        )
    values = [z.get(ZONE) for z in given]
    twice = sorted({str(v) for v in values if values.count(v) > 1})
    if twice:
        problems.append(f"{at}: zone {', '.join(twice)} listed twice")
    return problems


def input_problems(inputs: Mapping[str, object], *, enabled: bool) -> list[str]:
    """Why a create's zones by Agent label may not be used; empty when they may.

    The selector is Wingman's: a nodepool never gives :data:`INPUT` itself. A
    zone that gives its ``zone`` needs the setting, an InfraEnv off the
    convention shared by every zone of the nodepool, and a zone that can end a
    NodePool's name, each once.
    """
    problems: list[str] = []
    for index, pool in _pools(inputs, "nodepools"):
        where = f"nodepools[{index}]"
        if INPUT in pool:
            problems.append(
                f"{where}.{INPUT}: Wingman's, each zone's {ZONE_LABEL} (ADR-0073); leave it out"
            )
        problems += _split_problems(where, _zone_entries(pool), enabled=enabled)
    return problems


def flavor_problems(values: Mapping[str, object]) -> list[str]:
    """A flavor never presets a NodePool's Agent selector: each zone's is the cluster's."""
    return [
        f"nodepools[{index}].{INPUT}: each zone's NodePool's own, which Wingman writes at create; "
        "a flavor does not set it"
        for index, pool in _pools(values, "nodepools")
        if INPUT in pool
    ]


def rendered_problems(inputs: Mapping[str, object], rendered: Mapping[str, object]) -> list[str]:
    """Each rendered nodepool whose ``matchAgentLabels`` lack the zone its input selects.

    The guard against a specs-project template that does not write the input:
    the NodePool would take Agents of every zone.
    """
    written = dict(_pools(rendered, "nodepool"))
    problems: list[str] = []
    for index, pool in _pools(inputs, "nodepools"):
        want, entry = selector_zone(pool, INPUT), written.get(index)
        if want is None or entry is None or selector_zone(entry) == want:
            continue
        problems.append(
            f"nodepool[{index}].{FILE_KEY}: the template wrote no {ZONE_LABEL}: {want}; the specs "
            f"project's cluster-template.j2 must render {INPUT} as {FILE_KEY}, and the "
            f"hostedclusters-setup chart must render it (patch 0003, {GUIDE})"
        )
    return problems


# ── An edit of an existing file ─────────────────────────────────────────────


EntryKey = Callable[[int, Mapping[str, object]], str]
"""What matches a file entry with itself in another version of the file (its NodePool)."""


def edit_problems(
    old: Mapping[str, object], new: Mapping[str, object], *, key: EntryKey
) -> list[str]:
    """Why an edit's Agent selectors may not be proposed; empty when they may.

    ``key`` is ``nodepool_names.entry_key`` with the cluster's name bound: what
    matches an entry with itself across the two files. An existing NodePool
    keeps its ``matchAgentLabels`` (another selector moves it to other Agents,
    and replaces every node of a Replace NodePool); a NodePool the edit adds
    with a zone selector is named ``<InfraEnv>-<zone>[-<suffix>]``.
    """
    before = {key(i, e): e for i, e in _pools(old, "nodepool")}
    problems: list[str] = []
    for index, entry in _pools(new, "nodepool"):
        where = f"nodepool[{index}]"
        had = before.get(key(index, entry))
        if had is not None:
            if had.get(FILE_KEY) != entry.get(FILE_KEY):
                problems.append(
                    f"{where}.{FILE_KEY}: an existing NodePool keeps its Agent selector; another "
                    "would move it to other Agents (ADR-0073): add a NodePool instead"
                )
            continue
        zone, infra_env, name = selector_zone(entry), entry.get("infraEnvName"), entry.get("name")
        if zone is None or not isinstance(infra_env, str) or not infra_env:
            continue
        base = zone_base(infra_env, zone)
        if not isinstance(name, str) or not (name == base or name.startswith(f"{base}-")):
            problems.append(
                f"{where}.name: a new NodePool that selects zone {zone} is named {base} or "
                f"{base}-<suffix> (ADR-0073)"
            )
    return problems
