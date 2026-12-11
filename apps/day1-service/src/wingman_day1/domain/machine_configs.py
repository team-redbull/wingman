"""Machine configs: the names a nodepool's ``configs`` may use, by the day1 CI's rule (ADR-0027).

A nodepool lists MachineConfig sources by name (``configs: [{name: ...}]``).
After the merge request is pushed, the day1 CI resolves each name to a file
under ``mc-files/`` in the day1 repo, renders it and writes the result into
the file's ``mcConfigMap``. A name that resolves nowhere fails that
pipeline, after the MR is open. Wingman applies the same rule first, so a
typo is a 422 on the form instead.

How the CI resolves a name, described here in Wingman's words:

1. **A network template comes first.** Each
   ``mc-files/templates/nm-conf-template-<hw>.bu`` is one hardware type
   ``<hw>``. A name that ends in ``-<hw>`` is rendered from that template
   for the cluster whose file lists it. When several types match, the
   longest wins: ``nm-conf-x-dell-data`` is ``dell-data``, not ``dell``.
   The name ``nm-conf`` itself is rendered from the generic template
   ``mc-files/templates/nm-conf-template.bu``, for any hardware (ADR-0027's
   2026-11-12 amendment). Templates are tried before static files, so a
   static file whose name ends in ``-<hw>`` is never the one used.
2. **Otherwise it is a static file.** A ``<name>.bu`` anywhere wins over a
   file named exactly ``<name>``; within each, the ``mc-files/`` root wins
   over subfolders, and subfolders are taken in path order. ``templates/``
   is never a static source.
3. **A butane file's config name has no ``.bu``.** The CI renders ``x.bu``
   as the config ``x``, and the name ``x.bu`` is never found. Any other
   file's config name is its whole file name.

Wingman narrows the rule in two ways. ``legacy/`` holds restored originals
of clusters not yet onboarded: the CI would find a name there, but Wingman
neither offers nor accepts one for a new flavor or cluster. Documentation
(``*.md``, dot files) is not a config.

A nodepool's ``configs`` entries are checked against this catalogue, and
expanded for the render, in :mod:`wingman_day1.domain.nodepool_configs`.
"""

from __future__ import annotations

import difflib
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Final

from wingman_core.domain.git import RepoPath
from wingman_day1.domain.paths import MC_FILES

NETWORK_CONFIG: Final = "nm-conf"
"""The entry name that stands for the cluster's own network config."""
TEMPLATES_DIR: Final = "templates"
LEGACY_DIR: Final = "legacy"
TEMPLATE_PREFIX: Final = "nm-conf-template-"
GENERIC_HARDWARE: Final = "generic"
"""The hardware that names the generic network template; never a ``-generic`` suffix."""
GENERIC_TEMPLATE: Final = "nm-conf-template.bu"
"""``mc-files/templates/nm-conf-template.bu``: the network template for any hardware."""
BUTANE_SUFFIX: Final = ".bu"
MAX_CONFIG_NAME: Final = 253
MAX_HARDWARE_NAME: Final = 63

_CONFIG_NAME = re.compile(r"[a-z0-9]([-a-z0-9.]*[a-z0-9])?")
_HARDWARE_NAME = re.compile(r"[a-z0-9]([-a-z0-9]*[a-z0-9])?")


@dataclass(frozen=True, slots=True)
class StaticConfig:
    """A static source a nodepool may name."""

    name: str
    path: RepoPath
    folder: str
    """Its folder under ``mc-files/``; ``""`` for the root."""


@dataclass(frozen=True, slots=True)
class HardwareType:
    """A hardware type: one ``templates/nm-conf-template-<name>.bu``, or the generic one."""

    name: str
    template: RepoPath

    @property
    def generic(self) -> bool:
        """The generic template, ``nm-conf-template.bu``, written as plain ``nm-conf``."""
        return self.name == GENERIC_HARDWARE


@dataclass(frozen=True, slots=True)
class ConfigEntry:
    """One ``configs`` entry as a person writes it."""

    name: str
    hardware: str | None = None

    def to_input(self) -> dict[str, str]:
        """The template-input shape: ``hardware`` only when set."""
        return {"name": self.name} | ({"hardware": self.hardware} if self.hardware else {})


def network_config_name(cluster_name: str, hardware: str) -> str:
    """``nm-conf-<clusterName>-<hw>``: the name a cluster file lists for its network config.

    The generic hardware is plain ``nm-conf``: the CI renders that name from
    the generic template, for any cluster.
    """
    if hardware == GENERIC_HARDWARE:
        return NETWORK_CONFIG
    return f"{NETWORK_CONFIG}-{cluster_name}-{hardware}"


def is_config_name(name: str) -> bool:
    """A name the CI can use: lowercase letters, digits, ``-`` and ``.``, at most 253 characters."""
    return len(name) <= MAX_CONFIG_NAME and _CONFIG_NAME.fullmatch(name) is not None


def _hardware_of(relative: Sequence[str]) -> str | None:
    """``("templates", "nm-conf-template-dell.bu")`` → ``dell``; anything else → ``None``.

    ``nm-conf-template.bu`` is the generic type; ``nm-conf-template-generic.bu``
    is no type (the name is reserved, and the catalogue says so).
    """
    if len(relative) != 2:  # templates/<file>: the CI does not look deeper
        return None
    filename = relative[1]
    if filename == GENERIC_TEMPLATE:
        return GENERIC_HARDWARE
    if not filename.startswith(TEMPLATE_PREFIX) or not filename.endswith(BUTANE_SUFFIX):
        return None
    hardware = filename.removeprefix(TEMPLATE_PREFIX).removesuffix(BUTANE_SUFFIX)
    if hardware == GENERIC_HARDWARE:
        return None
    if len(hardware) > MAX_HARDWARE_NAME or not _HARDWARE_NAME.fullmatch(hardware):
        return None
    return hardware


@dataclass(frozen=True, slots=True)
class _Candidate:
    order: tuple[int, int, tuple[str, ...]]
    path: RepoPath
    folder: str

    @property
    def in_legacy(self) -> bool:
        return self.folder.split("/", 1)[0] == LEGACY_DIR


def _scan(
    files: Iterable[RepoPath], root: RepoPath
) -> tuple[dict[str, HardwareType], dict[str, list[_Candidate]], list[str]]:
    """Every file under ``root``, in path order, sorted into what the CI reads it as.

    The hardware types; each name's static candidates, in no order yet; and
    why each file in ``templates/`` that is no hardware type is not.
    """
    depth = len(root.parts)
    hardware: dict[str, HardwareType] = {}
    candidates: dict[str, list[_Candidate]] = {}
    problems: list[str] = []
    for path in sorted(files, key=lambda p: p.parts):
        relative = path.parts[depth:]
        if path.parts[:depth] != root.parts or not relative:
            continue
        filename = relative[-1]
        if any(part.startswith(".") for part in relative) or filename.endswith(".md"):
            continue
        if relative[0] == TEMPLATES_DIR:
            found = _hardware_of(relative)
            if relative[-1] == f"{TEMPLATE_PREFIX}{GENERIC_HARDWARE}{BUTANE_SUFFIX}":
                problems.append(
                    f"{path}: {GENERIC_HARDWARE!r} is reserved for the generic template "
                    f"{GENERIC_TEMPLATE}, so it is no hardware type"
                )
            elif found is None:
                problems.append(
                    f"{path}: not named {TEMPLATE_PREFIX}<hardware>{BUTANE_SUFFIX} directly in "
                    f"{TEMPLATES_DIR}/, so it is no hardware type"
                )
            else:
                hardware[found] = HardwareType(found, path)
            continue
        butane = filename.endswith(BUTANE_SUFFIX)
        name = filename.removesuffix(BUTANE_SUFFIX) if butane else filename
        order = (0 if butane else 1, 0 if len(relative) == 1 else 1, relative)
        candidates.setdefault(name, []).append(_Candidate(order, path, "/".join(relative[:-1])))
    return hardware, candidates, problems


@dataclass(frozen=True, slots=True)
class MachineConfigCatalog:
    """What ``mc-files/`` offers: static configs, hardware types, and what is wrong with it."""

    static: Mapping[str, StaticConfig] = field(default_factory=dict)
    hardware: Mapping[str, HardwareType] = field(default_factory=dict)
    legacy: frozenset[str] = frozenset()
    """Names the CI would take from ``legacy/``; Wingman refuses them."""
    problems: tuple[str, ...] = ()
    """Files that cannot be offered, and why (a name a template captures, a duplicate)."""

    @classmethod
    def from_files(
        cls, files: Iterable[RepoPath], *, root: RepoPath = MC_FILES
    ) -> MachineConfigCatalog:
        """The catalogue of every file under ``root``, resolved in the CI's order."""
        hardware, candidates, problems = _scan(files, root)
        catalog = cls(hardware=hardware)
        static: dict[str, StaticConfig] = {}
        legacy: set[str] = set()
        for name, found in sorted(candidates.items()):
            found.sort(key=lambda c: c.order)
            used = found[0]
            elsewhere = [str(c.path) for c in found if not c.in_legacy and c is not used]
            if used.in_legacy:
                legacy.add(name)
                if elsewhere:
                    problems.append(
                        f"{name}: the CI uses {used.path}, not {', '.join(elsewhere)}; "
                        f"Wingman does not offer {LEGACY_DIR}/ configs"
                    )
                continue
            template = catalog.template_for(name)
            if template is not None:
                problems.append(
                    f"{used.path}: the CI renders the generic network template for "
                    f"{NETWORK_CONFIG} instead of this file"
                    if template.generic
                    else f"{used.path}: the name ends in -{template.name}, so the CI renders the "
                    f"{template.name} network template for it instead of this file"
                )
                continue
            if not is_config_name(name):
                problems.append(
                    f"{used.path}: {name!r} is not a usable config name (lowercase letters, "
                    f"digits, '-' and '.', at most {MAX_CONFIG_NAME} characters)"
                )
                continue
            if elsewhere:
                problems.append(f"{name}: also in {', '.join(elsewhere)}; the CI uses {used.path}")
            static[name] = StaticConfig(name, used.path, used.folder)
        return cls(static, hardware, frozenset(legacy), tuple(problems))

    def static_configs(self) -> list[StaticConfig]:
        """Static configs, the root's first, then by folder and name."""
        return sorted(self.static.values(), key=lambda c: (c.folder != "", c.folder, c.name))

    def hardware_types(self) -> list[HardwareType]:
        """Hardware types: the generic one first, then by name."""
        return sorted(self.hardware.values(), key=lambda h: (not h.generic, h.name))

    def template_for(self, name: str) -> HardwareType | None:
        """The network template the CI renders ``name`` from.

        Plain ``nm-conf`` is the generic template's (when there is one); any
        other name, the longest ``-<hw>`` it ends in. ``generic`` is never a suffix.
        """
        if name == NETWORK_CONFIG:
            return self.hardware.get(GENERIC_HARDWARE)
        typed = (h for h in self.hardware if h != GENERIC_HARDWARE)
        for hardware in sorted(typed, key=lambda h: (-len(h), h)):
            if name.endswith(f"-{hardware}"):
                return self.hardware[hardware]
        return None

    def hardware_choices(self) -> str:
        """The hardware types, for a message."""
        if not self.hardware:
            return f"mc-files/{TEMPLATES_DIR}/ has no {TEMPLATE_PREFIX}<hardware>{BUTANE_SUFFIX}"
        return "one of " + ", ".join(h.name for h in self.hardware_types())

    def did_you_mean(self, name: str) -> str:
        """A close static name or ``nm-conf``, for a message; empty when none is close."""
        close = difflib.get_close_matches(name, [*self.static, NETWORK_CONFIG], n=1, cutoff=0.8)
        return f" (did you mean {close[0]!r}?)" if close else ""
