"""What a render of the cluster template gets, checked safe to paste into YAML (ADR-0013).

Inputs are pasted into YAML text, so :func:`check_inputs` refuses values
that could change the document's structure (a newline could add a
``vlanId:`` key; a quote or a backslash could break out of a quoted scalar) before
anything is rendered. :func:`build_inputs` assembles what a render gets: a
spec's preset values, the user's values, and the reserved inputs Wingman
sets itself.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import Final, cast

from wingman_day1.domain.errors import RenderError
from wingman_day1.domain.template import LEGACY_IDENTITY_ALIASES

MAX_VALUE_LENGTH: Final = 253
MAX_DEPTH: Final = 6
MAX_LEAVES: Final = 500

_UNSAFE_CATEGORIES: Final = frozenset({"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"})
_YAML_ESCAPES: Final = frozenset('"\\')
_SAFE_KEY = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_./-]*$")
_EMPTY: Final[Mapping[str, object]] = MappingProxyType({})


def _text_problems(path: str, value: str, *, what: str) -> list[str]:
    problems: list[str] = []
    if len(value) > MAX_VALUE_LENGTH:
        problems.append(f"{path}: {what} is longer than {MAX_VALUE_LENGTH} characters")
    unsafe = sorted(
        {c for c in value if unicodedata.category(c) in _UNSAFE_CATEGORIES or c in _YAML_ESCAPES}
    )
    if unsafe:
        shown = ", ".join(f"U+{ord(c):04X}" for c in unsafe)
        problems.append(
            f"{path}: {what} must be one line of plain text without quotes or backslashes "
            f"(found {shown})"
        )
    return problems


class _InputChecker:
    def __init__(self) -> None:
        self.problems: list[str] = []
        self.leaves = 0

    def value(self, path: str, value: object, depth: int) -> None:
        if isinstance(value, str):
            self.leaves += 1
            self.problems.extend(_text_problems(path, value, what="a value"))
        elif value is None or isinstance(value, (bool, int, float)):
            self.leaves += 1
        elif isinstance(value, Mapping):
            if self._too_deep(path, depth):
                return
            for key, item in cast("Mapping[object, object]", value).items():
                if not isinstance(key, str) or not _SAFE_KEY.match(key):
                    self.problems.append(
                        f"{path}: key {key!r} must be letters, digits, '_', '.', '/' or '-'"
                    )
                    continue
                self.problems.extend(_text_problems(f"{path}[{key}]", key, what="a key"))
                self.value(f"{path}[{key}]", item, depth + 1)
        elif isinstance(value, (list, tuple)):
            if self._too_deep(path, depth):
                return
            for index, item in enumerate(cast("Sequence[object]", value)):
                self.value(f"{path}[{index}]", item, depth + 1)
        else:
            self.problems.append(f"{path}: a {type(value).__name__} is not a JSON value")

    def _too_deep(self, path: str, depth: int) -> bool:
        if depth > MAX_DEPTH:
            self.problems.append(f"{path}: nested deeper than {MAX_DEPTH} levels")
            return True
        return False


def check_inputs(inputs: Mapping[str, object]) -> list[str]:
    """Why ``inputs`` are unsafe to paste into YAML; empty when they are safe.

    Values are rendered into YAML text, so a newline could add keys such as
    ``vlanId`` and a double quote or a backslash could escape a quoted scalar. Every
    string (value or nested key) must therefore be one line of plain text:
    no control, format, separator or unassigned characters, no quote or
    backslash, at most 253 characters. Top-level names must be Jinja
    identifiers; nested keys may also use ``.``, ``/`` and ``-`` (node label
    keys like ``topology.kubernetes.io/zone``). Only JSON values are allowed,
    at most 6 levels deep and 500 values in all.
    """
    checker = _InputChecker()
    for name, value in inputs.items():
        if not isinstance(name, str) or not name.isidentifier():
            checker.problems.append(f"input name {name!r} is not an identifier")
            continue
        checker.value(name, value, 1)
    if checker.leaves > MAX_LEAVES:
        checker.problems.append(f"{checker.leaves} values given; the limit is {MAX_LEAVES}")
    return checker.problems


def _merge(base: Mapping[str, object], override: Mapping[str, object]) -> dict[str, object]:
    """``override`` over ``base``: mappings merge recursively, lists and scalars replace."""
    merged = dict(base)
    for key, value in override.items():
        current = merged.get(key)
        if isinstance(current, Mapping) and isinstance(value, Mapping):
            merged[key] = _merge(
                cast("Mapping[str, object]", current), cast("Mapping[str, object]", value)
            )
        else:
            merged[key] = value
    return merged


def build_inputs(
    *,
    variables: Mapping[str, object],
    cluster_name: str,
    site: str,
    mce: str,
    openshift_release_version: str | None,
    presets: Mapping[str, object] = _EMPTY,
) -> dict[str, object]:
    """The inputs a render gets: ``presets``, then ``variables``, then the reserved inputs.

    The reserved inputs come from the request, never from ``variables``; the
    web app sends them there too, so a copy that disagrees with the request
    is refused rather than silently replaced. The release version comes
    from the argument, else from the merged values (a spec may preset it).

    Raises:
        RenderError: a reserved input in ``variables`` disagrees with the
            request, or no release version is given.
    """
    expected: dict[str, object] = {
        "cluster_name": cluster_name,
        "site": site,
        "site_name": site,
        "mce": mce,
        "mce_name": mce,
    }
    if openshift_release_version is not None:
        expected["openshift_release_version"] = openshift_release_version
    mismatches = [
        f"{key} is {variables[key]!r} but the request says {want!r}"
        for key, want in expected.items()
        if key in variables and variables[key] != want
    ]
    if mismatches:
        raise RenderError("the inputs disagree with the request", mismatches)
    merged = _merge(presets, variables)
    for alias in LEGACY_IDENTITY_ALIASES:
        merged.pop(alias, None)
    version = openshift_release_version or merged.get("openshift_release_version")
    if not isinstance(version, str) or not version.strip():
        raise RenderError(
            "no OpenShift release version given",
            ["openshift_release_version is required (it becomes the file's mastertag)"],
        )
    merged.update(cluster_name=cluster_name, site=site, mce=mce, openshift_release_version=version)
    return merged
