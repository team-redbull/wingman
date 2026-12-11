"""A nodepool's ``configs``: checked against the machine-config catalogue, expanded (ADR-0027).

A nodepool entry is ``{name: <static config>}`` or ``{name: nm-conf,
hardware: <hw>}``. The second is the cluster's own network config:
:func:`expand_network_configs` turns it into ``{name:
nm-conf-<clusterName>-<hw>}`` before the shared template renders, so the
template and the file the CI reads keep the shape they have. The hardware
``generic`` (reserved) stands for the generic template and is written as
plain ``{name: nm-conf}``. An entry without hardware is not the generic one:
in a flavor's rule and the nodepool defaults it means "the nodepool picks".

How the day1 CI resolves a name, and the catalogue of ``mc-files/``, are
:mod:`wingman_day1.domain.machine_configs`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final, cast

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from wingman_day1.domain.errors import InvalidNodepoolDefaultsError
from wingman_day1.domain.machine_configs import (
    BUTANE_SUFFIX,
    GENERIC_HARDWARE,
    GENERIC_TEMPLATE,
    LEGACY_DIR,
    MAX_CONFIG_NAME,
    MAX_HARDWARE_NAME,
    NETWORK_CONFIG,
    TEMPLATES_DIR,
    ConfigEntry,
    MachineConfigCatalog,
    is_config_name,
    network_config_name,
)

MAX_DEFAULT_CONFIGS: Final = 50
_ENTRY_KEYS: Final = frozenset({"name", "hardware"})
_ENTRY_SHAPE: Final = "{name: <config>} or {name: nm-conf, hardware: <type>}"


# ── Checking and expanding nodepool entries ──────────────────────────────────


@dataclass(frozen=True, slots=True)
class _Rules:
    catalog: MachineConfigCatalog
    cluster_name: str | None
    """The chart's clusterName at create; ``None`` for a flavor or the defaults."""
    hardware_required: bool = True
    """``False`` only in the defaults, where the hardware type is chosen per nodepool."""


def _parse_entry(where: str, raw: object) -> tuple[ConfigEntry | None, list[str]]:
    if not isinstance(raw, Mapping):
        return None, [f"{where}: must be {_ENTRY_SHAPE}"]
    entry = cast("Mapping[object, object]", raw)
    problems: list[str] = []
    unknown = sorted(str(k) for k in entry if k not in _ENTRY_KEYS)
    if unknown:
        problems.append(
            f"{where}: unknown keys {', '.join(unknown)} (an entry has name and hardware)"
        )
    name, hardware = entry.get("name"), entry.get("hardware")
    if not isinstance(name, str) or not name:
        problems.append(f"{where}: name is required")
    if hardware is not None and not isinstance(hardware, str):
        problems.append(f"{where}: hardware must be a string")
    if problems or not isinstance(name, str):
        return None, problems
    return ConfigEntry(name, hardware if isinstance(hardware, str) and hardware else None), []


def _network_problems(where: str, entry: ConfigEntry, rules: _Rules) -> list[str]:
    catalog = rules.catalog
    if entry.hardware is None:
        if not rules.hardware_required:
            return []
        return [f"{where}: {NETWORK_CONFIG} needs a hardware type, {catalog.hardware_choices()}"]
    if entry.hardware not in catalog.hardware:
        if entry.hardware == GENERIC_HARDWARE:
            return [
                f"{where}: no generic network template mc-files/{TEMPLATES_DIR}/"
                f"{GENERIC_TEMPLATE}; {catalog.hardware_choices()}"
            ]
        return [f"{where}: no hardware type {entry.hardware!r}, {catalog.hardware_choices()}"]
    if rules.cluster_name is None:
        return []
    name = network_config_name(rules.cluster_name, entry.hardware)
    read_as = catalog.template_for(name)
    if read_as is not None and read_as.name != entry.hardware:
        return [
            f"{where}: the {entry.hardware} network config would be named {name!r}, which the "
            f"CI reads as hardware {read_as.name!r}"
        ]
    if not is_config_name(name):
        return [f"{where}: {name!r} is longer than {MAX_CONFIG_NAME} characters"]
    return []


def _entry_problems(where: str, entry: ConfigEntry, rules: _Rules) -> list[str]:
    catalog = rules.catalog
    if entry.name == NETWORK_CONFIG:
        return _network_problems(where, entry, rules)
    if entry.hardware is not None:
        return [f"{where}: hardware applies only to {NETWORK_CONFIG}, not to {entry.name!r}"]
    template = catalog.template_for(entry.name)
    if template is not None:
        if rules.cluster_name is not None and entry.name == network_config_name(
            rules.cluster_name, template.name
        ):
            return []  # this cluster's own network config, written out by hand
        whose = "one cluster's" if rules.cluster_name is None else "another cluster's"
        return [
            f"{where}: {entry.name!r} is {whose} network config name; write "
            f"{{name: {NETWORK_CONFIG}, hardware: {template.name}}} instead"
        ]
    if entry.name in catalog.static:
        return []
    base = entry.name.removesuffix(BUTANE_SUFFIX)
    if base != entry.name and base in catalog.static:
        return [f"{where}: write {base!r} without {BUTANE_SUFFIX}: the CI names a butane config so"]
    if entry.name in catalog.legacy:
        return [
            f"{where}: {entry.name!r} is only in mc-files/{LEGACY_DIR}/ (restored originals of "
            "clusters not yet onboarded), which Wingman does not offer"
        ]
    return [
        f"{where}: no machine config {entry.name!r} in mc-files/{catalog.did_you_mean(entry.name)}"
    ]


def _list_problems(where: str, entries: Sequence[object], rules: _Rules) -> list[str]:
    problems: list[str] = []
    seen: dict[tuple[str, str | None], int] = {}
    for index, raw in enumerate(entries):
        at = f"{where}[{index}]"
        entry, shape = _parse_entry(at, raw)
        if entry is None:
            problems.extend(shape)
            continue
        found = _entry_problems(at, entry, rules)
        problems.extend(found)
        if found:
            continue
        key = (entry.name, entry.hardware)
        if key in seen:
            problems.append(f"{at}: the same entry as {where}[{seen[key]}]")
        else:
            seen[key] = index
    return problems


def _nodepool_config_lists(
    inputs: Mapping[str, object],
) -> tuple[list[tuple[str, Sequence[object]]], list[str]]:
    pools = inputs.get("nodepools")
    if pools is None:
        return [], []
    if not isinstance(pools, (list, tuple)):
        return [], ["nodepools: must be a list"]
    lists: list[tuple[str, Sequence[object]]] = []
    problems: list[str] = []
    for index, pool in enumerate(cast("Sequence[object]", pools)):
        if not isinstance(pool, Mapping):
            problems.append(f"nodepools[{index}]: must be a mapping")
            continue
        configs = cast("Mapping[str, object]", pool).get("configs")
        if configs is None:
            continue
        if not isinstance(configs, (list, tuple)):
            problems.append(f"nodepools[{index}].configs: must be a list of {_ENTRY_SHAPE}")
            continue
        lists.append((f"nodepools[{index}].configs", cast("Sequence[object]", configs)))
    return lists, problems


def _nodepool_problems(inputs: Mapping[str, object], rules: _Rules) -> list[str]:
    lists, problems = _nodepool_config_lists(inputs)
    for where, entries in lists:
        problems.extend(_list_problems(where, entries, rules))
    return problems


def flavor_config_problems(
    values: Mapping[str, object], catalog: MachineConfigCatalog
) -> list[str]:
    """Why a flavor's ``nodepools[i].configs`` presets break the rule; empty when they don't."""
    return _nodepool_problems(values, _Rules(catalog, None))


def cluster_config_problems(
    inputs: Mapping[str, object], catalog: MachineConfigCatalog, *, cluster_name: str
) -> list[str]:
    """Why a create's ``nodepools[i].configs`` break the rule, for the chart's ``cluster_name``."""
    return _nodepool_problems(inputs, _Rules(catalog, cluster_name))


def network_choice_problems(
    where: str, hardware: str, catalog: MachineConfigCatalog, *, cluster_name: str
) -> list[str]:
    """Why ``hardware`` cannot be a nodepool's network config for ``cluster_name``.

    The type must exist, and the CI must read the expanded name
    ``nm-conf-<clusterName>-<hw>`` as that type (an overlapping type can
    capture it).
    """
    return _network_problems(
        where, ConfigEntry(NETWORK_CONFIG, hardware), _Rules(catalog, cluster_name)
    )


def expand_network_configs(inputs: Mapping[str, object], *, cluster_name: str) -> dict[str, object]:
    """The inputs with each ``{name: nm-conf, hardware: <hw>}`` as ``{name: nm-conf-<c>-<hw>}``.

    Every other entry keeps only its ``name``. Inputs that are not the
    expected shape are left as they are; check them first with
    :func:`cluster_config_problems`. ``inputs`` is not changed.
    """
    pools = inputs.get("nodepools")
    if not isinstance(pools, (list, tuple)):
        return dict(inputs)
    expanded_pools: list[object] = []
    for pool in cast("Sequence[object]", pools):
        configs = (
            cast("Mapping[str, object]", pool).get("configs") if isinstance(pool, Mapping) else None
        )
        if not isinstance(configs, (list, tuple)):
            expanded_pools.append(pool)
            continue
        expanded: list[object] = []
        for raw in cast("Sequence[object]", configs):
            entry, _ = _parse_entry("", raw)
            if entry is None:
                expanded.append(raw)
            elif entry.name == NETWORK_CONFIG and entry.hardware is not None:
                expanded.append({"name": network_config_name(cluster_name, entry.hardware)})
            else:
                expanded.append({"name": entry.name})
        expanded_pools.append({**cast("Mapping[str, object]", pool), "configs": expanded})
    return {**inputs, "nodepools": expanded_pools}


# ── Nodepool defaults ────────────────────────────────────────────────────────


class _DefaultEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=MAX_CONFIG_NAME)
    hardware: str | None = Field(default=None, max_length=MAX_HARDWARE_NAME)


class _DefaultsDocument(BaseModel):
    model_config = ConfigDict(extra="forbid")

    configs: list[_DefaultEntry] = Field(default_factory=list, max_length=MAX_DEFAULT_CONFIGS)


@dataclass(frozen=True, slots=True)
class NodepoolDefaults:
    """The configs a new nodepool starts with (``nodepool-defaults.yaml``).

    They are served to the web app, which fills a nodepool with them when one
    is added. Day1 never applies them to a flavor or cluster that exists.
    """

    configs: tuple[ConfigEntry, ...] = ()


def parse_nodepool_defaults(content: str) -> NodepoolDefaults:
    """Parse ``nodepool-defaults.yaml``; an empty file is no defaults.

    Raises ``InvalidNodepoolDefaultsError`` with every problem found.
    """
    try:
        document = yaml.safe_load(content)
    except yaml.YAMLError as exc:
        raise InvalidNodepoolDefaultsError(
            "nodepool-defaults.yaml is not valid YAML", [str(exc)]
        ) from exc
    if document is None:
        return NodepoolDefaults()
    if not isinstance(document, dict):
        raise InvalidNodepoolDefaultsError("nodepool-defaults.yaml is not a YAML mapping")
    try:
        parsed = _DefaultsDocument.model_validate(document)
    except ValidationError as exc:
        raise InvalidNodepoolDefaultsError(
            "nodepool-defaults.yaml is not a valid defaults document",
            [
                f"{'.'.join(str(p) for p in e['loc']) or '(document)'}: {e['msg']}"
                for e in exc.errors()
            ],
        ) from exc
    return NodepoolDefaults(tuple(ConfigEntry(e.name, e.hardware or None) for e in parsed.configs))


def defaults_problems(defaults: NodepoolDefaults, catalog: MachineConfigCatalog) -> list[str]:
    """Default entries that would not resolve; ``nm-conf`` may leave hardware to the nodepool."""
    return _list_problems(
        "configs",
        [entry.to_input() for entry in defaults.configs],
        _Rules(catalog, None, hardware_required=False),
    )
