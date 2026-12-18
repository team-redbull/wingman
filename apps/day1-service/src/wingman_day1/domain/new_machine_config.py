"""A new machine config, written from the Configs page (ADR-0077's 2026-12-18 amendment).

A person names it and writes its Butane; Wingman saves it as
``mc-files/<name>.bu`` by merge request. The rules, in plain words:

- **the name** is a config name the day1 CI can resolve to this file
  (ADR-0027): lowercase letters, digits, ``-`` and ``.``; not ``nm-conf``
  and not ending in a hardware type's ``-<hw>``, which the CI renders from a
  network template instead; and not one ``mc-files/`` already has, in any
  folder (``.bu`` or not, ``legacy/`` included), since the CI would take one
  of the two;
- **the Butane** reads as one YAML mapping once ``{OPENSHIFT_VERSION}`` is
  filled in; its ``variant`` is ``openshift``; it has a ``metadata.name``;
  and its top-level ``version`` is exactly ``{OPENSHIFT_VERSION}``, which the
  platform CI fills with each cluster's OpenShift version, so the config
  follows the version of every cluster that names it (the user, 2026-12-18:
  "make it must use {OPENSHIFT_VERSION} inside the butane").
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Final, cast

import yaml

from wingman_core.domain.git import RepoPath
from wingman_day1.domain.cluster_file import StrictLoader
from wingman_day1.domain.machine_configs import (
    BUTANE_SUFFIX,
    MAX_CONFIG_NAME,
    NETWORK_CONFIG,
    MachineConfigCatalog,
    is_config_name,
)
from wingman_day1.domain.paths import MC_FILES

OPENSHIFT_VERSION: Final = "{OPENSHIFT_VERSION}"
"""What the platform CI replaces with the cluster's OpenShift version."""
VARIANT: Final = "openshift"
MAX_BUTANE: Final = 64 * 1024
"""A Butane longer than this many characters is refused: a config is a few files' worth."""
_FILLED: Final = "4.0.0-openshift-version"
"""What the placeholder reads as while checking: a version-like word nobody types."""


class ButaneRule(StrEnum):
    """One rule of a new config's Butane, in the order they are checked."""

    YAML = "yaml"
    VARIANT = "variant"
    METADATA_NAME = "metadata-name"
    VERSION = "version"


@dataclass(frozen=True, slots=True)
class ButaneCheck:
    """One rule, and whether the Butane keeps it: ``None`` when it could not be checked."""

    rule: ButaneRule
    ok: bool | None
    detail: str | None = None
    """Why it does not, in plain words."""


def new_config_path(name: str) -> RepoPath:
    """``mc-files/<name>.bu``: where a new config is written."""
    return RepoPath.of(*MC_FILES.parts, f"{name}{BUTANE_SUFFIX}")


def is_new_config_path(path: RepoPath) -> bool:
    """``mc-files/<name>.bu``, where Wingman writes a new config; any other path is not one."""
    parts = path.parts
    return (
        len(parts) == len(MC_FILES.parts) + 1
        and parts[0] == MC_FILES.value
        and (parts[-1].endswith(BUTANE_SUFFIX))
    )


def name_problems(name: str, catalog: MachineConfigCatalog) -> list[str]:
    """Why ``name`` cannot be a new config's name, before asking whether it is taken."""
    if not is_config_name(name):
        return [
            f"name {name!r} is not a config name: lowercase letters, digits, '-' and '.', "
            f"starting and ending with a letter or digit, at most {MAX_CONFIG_NAME} characters"
        ]
    if name == NETWORK_CONFIG:
        return [f"name {name!r} is the cluster's own network config, rendered from a template"]
    template = catalog.template_for(name)
    if template is not None:
        return [
            f"name {name!r} ends in -{template.name}: the CI renders the {template.name} network "
            "template for that name instead of a file"
        ]
    return []


def taken_by(name: str, files: Iterable[RepoPath]) -> RepoPath | None:
    """The file under ``mc-files/`` the CI could resolve ``name`` to already, if any.

    ``<name>.bu`` or a file named exactly ``<name>``, in any folder
    (``legacy/`` too); ``templates/`` holds no static config.
    """
    wanted = {name, f"{name}{BUTANE_SUFFIX}"}
    depth = len(MC_FILES.parts)
    for path in sorted(files, key=lambda p: p.parts):
        relative = path.parts[depth:]
        if path.parts[:depth] != MC_FILES.parts or not relative or relative[0] == "templates":
            continue
        if relative[-1] in wanted:
            return path
    return None


def butane_checks(text: str) -> list[ButaneCheck]:
    """Every rule of a new config's Butane, each kept, broken, or unchecked (the YAML broke)."""
    document = _document(text)
    if isinstance(document, str):
        unchecked = [ButaneCheck(rule, None) for rule in ButaneRule if rule is not ButaneRule.YAML]
        return [ButaneCheck(ButaneRule.YAML, False, document), *unchecked]
    checks = [ButaneCheck(ButaneRule.YAML, True)]
    variant = document.get("variant")
    checks.append(
        ButaneCheck(ButaneRule.VARIANT, True)
        if variant == VARIANT
        else ButaneCheck(
            ButaneRule.VARIANT,
            False,
            f"variant is {_shown(variant)}: it must be {VARIANT}"
            if variant is not None
            else f"variant is missing: it must be {VARIANT}",
        )
    )
    metadata = document.get("metadata")
    name = (
        cast("Mapping[str, object]", metadata).get("name") if isinstance(metadata, dict) else None
    )
    checks.append(
        ButaneCheck(ButaneRule.METADATA_NAME, True)
        if isinstance(name, str) and name.strip()
        else ButaneCheck(
            ButaneRule.METADATA_NAME, False, "metadata.name is missing: the MachineConfig's name"
        )
    )
    checks.append(_version_check(document))
    return checks


def butane_problems(text: str) -> list[str]:
    """What breaks a rule, one line each; empty when the Butane can be saved."""
    return [c.detail for c in butane_checks(text) if c.ok is False and c.detail]


def _version_check(document: Mapping[str, object]) -> ButaneCheck:
    version = document.get("version")
    if version == _FILLED:
        return ButaneCheck(ButaneRule.VERSION, True)
    why = (
        "the platform CI fills it with each cluster's OpenShift version, so the config "
        "follows the version of every cluster that names it"
    )
    if version is None:
        return ButaneCheck(
            ButaneRule.VERSION, False, f"version is missing: it must be {OPENSHIFT_VERSION}; {why}"
        )
    shown = _shown(version).replace(_FILLED, OPENSHIFT_VERSION)
    return ButaneCheck(
        ButaneRule.VERSION,
        False,
        f"version is {shown}: it must be exactly {OPENSHIFT_VERSION}; {why}",
    )


def _document(text: str) -> Mapping[str, object] | str:
    """The Butane's one mapping once the placeholder is filled in, or why there is none."""
    if len(text) > MAX_BUTANE:
        return f"the Butane is {len(text)} characters; at most {MAX_BUTANE}"
    filled = text.replace(OPENSHIFT_VERSION, _FILLED)
    try:
        documents = [d for d in yaml.load_all(filled, Loader=StrictLoader) if d is not None]
    except yaml.YAMLError as exc:
        first = str(exc).splitlines()[0] if str(exc) else "it does not parse"
        return f"not valid YAML once {OPENSHIFT_VERSION} is filled in: {first}"
    if len(documents) != 1 or not isinstance(documents[0], dict):
        return "a Butane config is one YAML mapping (variant, version, metadata, ...)"
    return cast("Mapping[str, object]", documents[0])


def _shown(value: object) -> str:
    """A value as the person wrote it, for a message: ``4.16``, ``'4.16.0'``."""
    return repr(value) if isinstance(value, str) else str(value)
