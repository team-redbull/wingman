"""What a new Customer MCE's request must be before create-upi-cluster is started (ADR-0082).

The name follows the convention for its site (``names.describe_mce``) and
the workflow's own limits: one letter as its id, at most 27 characters, and
never a seed's name, which it refuses for a cluster with a day1 folder. The
MCE's ``values.yaml`` is optional: one YAML mapping of at most 64 KiB.
"""

from __future__ import annotations

import re
from typing import Final

from wingman_core.domain.cluster_kinds import MceKind, mce_kind
from wingman_day1.domain.cluster_file import load_values
from wingman_day1.domain.errors import InvalidClusterFileError
from wingman_day1.domain.names import describe_mce

MAX_NEW_MCE_NAME: Final = 27
"""The longest cluster name create-upi-cluster takes (its vSphere names hold it)."""
MAX_VALUES_BYTES: Final = 64 * 1024
_NAME = re.compile(r"[a-z0-9-]+")
_ID = re.compile(r"[a-z]")


def new_mce_problems(name: str, *, site: str, prefix: str = "") -> list[str]:
    """Every reason ``name`` may not be a new MCE's at ``site``; empty when it may.

    ``prefix`` is the network's site prefix (``names.py``).
    """
    if mce_kind(name) is MceKind.SEED:
        return [f"{name!r} is a seed's name: the workflow creates Customer MCEs only"]
    naming = describe_mce(name, site=site, prefix=prefix)
    problems = list(naming.problems)
    if not problems and not _NAME.fullmatch(name):
        problems.append(f"MCE {name!r} must be lowercase letters, digits and '-'")
    if naming.letter is not None and not _ID.fullmatch(naming.letter):
        problems.append(f"MCE {name!r} must end in one letter, a to z, not {naming.letter!r}")
    if len(name) > MAX_NEW_MCE_NAME:
        problems.append(
            f"MCE {name!r} is {len(name)} characters; create-upi-cluster takes at most "
            f"{MAX_NEW_MCE_NAME}"
        )
    return problems


def mce_values_problems(text: str) -> list[str]:
    """Why ``text`` is not an MCE's ``values.yaml``; empty when it is one YAML mapping."""
    size = len(text.encode("utf-8", errors="surrogatepass"))
    if size > MAX_VALUES_BYTES:
        return [f"values are {size} bytes; the workflow takes at most {MAX_VALUES_BYTES}"]
    try:
        load_values(text)
    except InvalidClusterFileError as exc:
        return [f"values: {problem}" for problem in exc.problems or (str(exc),)]
    return []
