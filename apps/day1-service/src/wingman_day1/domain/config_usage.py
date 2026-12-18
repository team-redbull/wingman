"""What uses each machine config, network template and tuning profile (ADR-0077).

The Configs page lists every file Wingman reads as a config, and one rule
decides whether anything uses it. The rule errs on the side of used: a file
is kept whenever something might name it, and deleting one is a merge
request a person opens and another approves.

A **source** is one thing that may name configs: a NodePool of a cluster
file, a cluster file's ``mcFiles``, a flavor version, an open merge
request's added lines, a replacement policy's ``to``, the nodepool
defaults. What it names (:class:`Names`) is read in one of two ways:

- **by its shape**: config names (``configs`` entries, ``mcFiles``),
  hardware types named as such (a flavor's ``{name: nm-conf, hardware}``,
  a policy's ``toHardware``) and tuning profile names;
- **as words**, for a text that does not parse, or a merge request's added
  lines: every word that could be a name counts as a config, a hardware
  type and a profile at once.

A config name counts for its static file and, when the day1 CI renders it
from a template, for that template (ADR-0027: plain ``nm-conf`` the generic
one, else the longest ``-<hw>`` suffix). A profile name counts for the
shared profile, and, in a source that is part of a cluster file, for that
cluster's own variant too (ADR-0061), even where the variant shadows it.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Final, cast

from wingman_core.domain.git import RepoPath
from wingman_day1.domain.cluster_file import NodePoolValues
from wingman_day1.domain.machine_configs import (
    GENERIC_HARDWARE,
    NETWORK_CONFIG,
    MachineConfigCatalog,
)
from wingman_day1.domain.policies import Replace
from wingman_day1.domain.tuning_profiles import TUNING_INPUT, TuningCatalog, tuning_names

_TOKEN = re.compile(r"[A-Za-z0-9._-]+")
_NAME = re.compile(r"[a-z0-9]([-a-z0-9.]*[a-z0-9])?")
_FILE_SUFFIXES: Final = (".bu", ".yaml")
_NETWORK_PREFIX: Final = f"{NETWORK_CONFIG}-"
MC_FILES_KEY: Final = "mcFiles"
"""The CI's top-level list of the configs a cluster file renders (an automation key, ADR-0012)."""


class ConfigKind(StrEnum):
    """What a config file is to Wingman."""

    MACHINE_CONFIG = "machine-config"
    """A static file of ``mc-files/`` a nodepool names (ADR-0027)."""
    NETWORK_TEMPLATE = "network-template"
    """``mc-files/templates/nm-conf-template[-<hw>].bu``: one hardware type."""
    TUNING_PROFILE = "tuning-profile"
    """``tuning/<name>.yaml``, shared (ADR-0061)."""
    TUNING_VARIANT = "tuning-variant"
    """``tuning/<cluster>/<name>.yaml``: one cluster's own."""


class ConfigState(StrEnum):
    """What the Configs page says of a file."""

    USED = "used"
    UNUSED = "unused"
    ORPHANED = "orphaned"
    """A tuning variant whose cluster has no file, and that nothing names: left by a deleted one."""


@dataclass(frozen=True, slots=True, order=True)
class ConfigId:
    """A config as sources name it: a config name, a hardware type, a profile and its cluster."""

    kind: ConfigKind
    name: str
    cluster: str | None = None
    """A tuning variant's cluster, its folder under ``tuning/``."""


@dataclass(frozen=True, slots=True)
class ConfigFile:
    """One file the Configs page lists."""

    id: ConfigId
    path: RepoPath


def config_files(catalog: MachineConfigCatalog, tuning: TuningCatalog) -> list[ConfigFile]:
    """Every file the catalogues offer, by kind: what the Configs page lists.

    Not ``legacy/`` (Wingman neither offers nor deletes it), nor a file a
    catalogue lists as a problem: Wingman does not know what it is.
    """
    files = [
        ConfigFile(ConfigId(ConfigKind.MACHINE_CONFIG, c.name), c.path)
        for c in catalog.static_configs()
    ]
    files += [
        ConfigFile(ConfigId(ConfigKind.NETWORK_TEMPLATE, h.name), h.template)
        for h in catalog.hardware_types()
    ]
    files += [
        ConfigFile(ConfigId(ConfigKind.TUNING_PROFILE, p.name), p.path) for p in tuning.profiles()
    ]
    files += [
        ConfigFile(ConfigId(ConfigKind.TUNING_VARIANT, name, cluster), found[name].path)
        for cluster, found in sorted(tuning.variants.items())
        for name in sorted(found)
    ]
    return files


# ── What one source names ────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class Names:
    """What one source names, by its shape and as words."""

    configs: frozenset[str] = frozenset()
    hardware: frozenset[str] = frozenset()
    tuning: frozenset[str] = frozenset()
    words: frozenset[str] = frozenset()
    """Each word of a text read as words: it counts as a config, a hardware type and a profile."""


def words_of(text: str) -> frozenset[str]:
    """Every word of ``text`` that could be a name; ``x.bu`` and ``x.yaml`` count as ``x`` too."""
    found: set[str] = set()
    for token in _TOKEN.findall(text):
        word = token.strip(".-")
        if not _NAME.fullmatch(word):
            continue
        found.add(word)
        for suffix in _FILE_SUFFIXES:
            if word.endswith(suffix) and len(word) > len(suffix):
                found.add(word.removesuffix(suffix))
    return frozenset(found)


def added_words(diff: str) -> frozenset[str]:
    """The words of the lines a unified diff adds (``+``, never the ``+++`` header)."""
    lines = (
        line[1:]
        for line in diff.splitlines()
        if line.startswith("+") and not line.startswith("+++")
    )
    return words_of("\n".join(lines))


def input_names(entries: object) -> Names:
    """A flavor's or the defaults' ``configs``: ``{name}``, or ``{name: nm-conf, hardware}``.

    ``nm-conf`` without a hardware type counts as plain ``nm-conf`` (the
    generic template), which keeps more, never less.
    """
    configs: set[str] = set()
    hardware: set[str] = set()
    for raw in cast("Sequence[object]", entries) if isinstance(entries, list) else []:
        entry = cast("Mapping[str, object]", raw) if isinstance(raw, Mapping) else {}
        name, kind = entry.get("name"), entry.get("hardware")
        if name == NETWORK_CONFIG and isinstance(kind, str) and kind:
            hardware.add(kind)
        elif isinstance(name, str) and name:
            configs.add(name)
    return Names(frozenset(configs), frozenset(hardware))


def flavor_names(values: Mapping[str, object]) -> Names:
    """What a flavor version's nodepools name: their ``configs`` and ``tuning_config``."""
    configs: set[str] = set()
    hardware: set[str] = set()
    tuning: set[str] = set()
    pools = values.get("nodepools")
    for raw in cast("Sequence[object]", pools) if isinstance(pools, list) else []:
        pool = cast("Mapping[str, object]", raw) if isinstance(raw, Mapping) else {}
        given = input_names(pool.get("configs"))
        configs |= given.configs
        hardware |= given.hardware
        tuning.update(tuning_names(pool.get(TUNING_INPUT)) or ())
    return Names(frozenset(configs), frozenset(hardware), frozenset(tuning))


def nodepool_names(pool: NodePoolValues) -> Names:
    """What one NodePool of a cluster file names: its ``configs`` and ``tuningConfig``."""
    return Names(
        configs=frozenset(pool.configs),
        tuning=frozenset(tuning_names(pool.tuning_config) or ()),
    )


def mc_files_words(content: str) -> frozenset[str]:
    """The words of a cluster file's top-level ``mcFiles`` list, read from its text.

    The CI renders only the configs an explicit ``mcFiles`` names; read as
    text, so a file is not parsed twice (its ``mcConfigMap`` may be large).
    """
    found: set[str] = set()
    lines = content.splitlines()
    for start, line in enumerate(lines):
        if not line.startswith(f"{MC_FILES_KEY}:"):
            continue
        block = [line.removeprefix(f"{MC_FILES_KEY}:")]
        for following in lines[start + 1 :]:
            if following and not following[0].isspace() and not following.startswith("-"):
                break  # the next top-level key
            block.append(following.split("#", 1)[0])
        found |= words_of("\n".join(block))
    return frozenset(found)


def replaced_ids(replace: Replace) -> list[ConfigId]:
    """What a replacement policy replaces: its ``from`` config, or its ``fromHardware`` ones."""
    if replace.machine_config is not None:
        return [ConfigId(ConfigKind.MACHINE_CONFIG, replace.machine_config.from_)]
    network = replace.network_config
    hardware = network.from_hardware if network is not None else ()
    return [ConfigId(ConfigKind.NETWORK_TEMPLATE, h) for h in hardware]


def replacement_names(replace: Replace) -> Names:
    """What a replacement policy uses: its ``to``. A ``from`` is no use."""
    if replace.machine_config is not None:
        return Names(configs=frozenset({replace.machine_config.to}))
    network = replace.network_config
    return Names(hardware=frozenset({network.to_hardware} if network is not None else ()))


# ── The index ────────────────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class Source[W]:
    """One thing that may name configs, ``who`` it is for the page."""

    who: W
    names: Names
    cluster: str | None = None
    """The chart's ``clusterName`` of the cluster file it is part of: its variants count."""


def rendered_from(
    name: str, catalog: MachineConfigCatalog, hardware: Collection[str] = ()
) -> str | None:
    """The hardware type whose template the CI renders the config ``name`` from, if any.

    ``hardware`` adds types with no template any more (a policy's
    ``fromHardware``), matched by the longest ``-<hw>`` suffix.
    """
    if name == NETWORK_CONFIG:
        return GENERIC_HARDWARE
    template = catalog.template_for(name)
    if template is not None:
        return template.name
    if not name.startswith(_NETWORK_PREFIX):
        return None
    typed = sorted((h for h in hardware if h != GENERIC_HARDWARE), key=lambda h: (-len(h), h))
    return next((h for h in typed if name.endswith(f"-{h}")), None)


def named_ids(
    names: Names,
    catalog: MachineConfigCatalog,
    *,
    cluster: str | None = None,
    hardware: Collection[str] = (),
) -> set[ConfigId]:
    """Every config ``names`` counts for (see the module's rule)."""
    found: set[ConfigId] = set()
    for name in names.configs | names.words:
        found.add(ConfigId(ConfigKind.MACHINE_CONFIG, name))
        rendered = rendered_from(name, catalog, hardware)
        if rendered is not None:
            found.add(ConfigId(ConfigKind.NETWORK_TEMPLATE, rendered))
    found.update(ConfigId(ConfigKind.NETWORK_TEMPLATE, h) for h in names.hardware | names.words)
    for profile in names.tuning | names.words:
        found.add(ConfigId(ConfigKind.TUNING_PROFILE, profile))
        if cluster is not None:
            found.add(ConfigId(ConfigKind.TUNING_VARIANT, profile, cluster))
    return found


@dataclass(frozen=True, slots=True)
class Usage[W]:
    """Who uses each config, and the clusters that have a file."""

    by_config: Mapping[ConfigId, tuple[W, ...]] = field(default_factory=dict)
    clusters: frozenset[str] = frozenset()

    def of(self, config: ConfigId) -> tuple[W, ...]:
        """Who uses ``config``, in the sources' order; none when nothing does."""
        return self.by_config.get(config, ())

    def state(self, config: ConfigId) -> ConfigState:
        """Used when anything names it; a variant of a cluster with no file is left behind."""
        if self.of(config):
            return ConfigState.USED
        if config.kind is ConfigKind.TUNING_VARIANT and config.cluster not in self.clusters:
            return ConfigState.ORPHANED
        return ConfigState.UNUSED


def usage[W](
    sources: Iterable[Source[W]],
    catalog: MachineConfigCatalog,
    *,
    clusters: Iterable[str] = (),
    hardware: Collection[str] = (),
) -> Usage[W]:
    """Who uses what: every source's ids, each user once per config, in the sources' order.

    ``clusters`` are the cluster names that have a file (on main or in an
    open merge request); ``hardware``, types with no template any more that
    a name may still end in (a policy's ``fromHardware``).
    """
    found: dict[ConfigId, dict[W, None]] = {}
    for source in sources:
        for config in named_ids(source.names, catalog, cluster=source.cluster, hardware=hardware):
            found.setdefault(config, {}).setdefault(source.who)
    return Usage({k: tuple(v) for k, v in found.items()}, frozenset(clusters))
