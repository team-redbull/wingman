"""The comment header Wingman keeps in a cluster file: where the file came from (ADR-0012).

Helm, ArgoCD and the CI scripts (they rewrite files preserving formatting)
all ignore comments, so Wingman's own bookkeeping lives in the file's
leading comment lines::

    # specName: "agent-standard"
    # specVersion: "1.0.0"
    # wingmanAddons: [{"team": "redbull", "name": "cluster-roles", ...}]

The first two lines are the legacy service's, so files it created still
link to their spec.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from wingman_day1.domain.addons import RequestedAddon

_HEADER = re.compile(r"^#\s*(?P<key>specName|specVersion|wingmanAddons):\s?(?P<value>.*)$")


@dataclass(frozen=True, slots=True)
class Provenance:
    """What the comment header says about where a cluster file came from."""

    spec_name: str | None = None
    spec_version: str | None = None
    requested_addons: tuple[RequestedAddon, ...] = ()
    problems: tuple[str, ...] = ()


def read_provenance(content: str) -> Provenance:
    """Read the leading comment lines; stops at the first line that is not a comment."""
    values: dict[str, str] = {}
    for line in content.splitlines():
        stripped = line.strip()
        if not stripped.startswith("#"):
            break
        match = _HEADER.match(stripped)
        if match:
            values.setdefault(match["key"], match["value"].strip())
    addons, problems = _parse_addons(values.get("wingmanAddons"))
    return Provenance(
        spec_name=_unquote(values.get("specName")),
        spec_version=_unquote(values.get("specVersion")),
        requested_addons=addons,
        problems=problems,
    )


def _unquote(value: str | None) -> str | None:
    if value is None:
        return None
    return value.strip().strip("\"'") or None


def _parse_addons(raw: str | None) -> tuple[tuple[RequestedAddon, ...], tuple[str, ...]]:
    if raw is None:
        return (), ()
    try:
        items = json.loads(raw)
        if not isinstance(items, list):
            raise TypeError("not a list")
        return tuple(
            RequestedAddon(
                team=str(item["team"]),
                name=str(item["name"]),
                version=str(item["version"]),
                override_values=dict(item.get("override_values") or {}),
            )
            for item in items
        ), ()
    except (ValueError, TypeError, KeyError, AttributeError) as exc:
        return (), (f"the wingmanAddons header line is unreadable: {type(exc).__name__}",)


def is_header_line(line: str) -> bool:
    """Whether ``line`` is one of Wingman's header lines (``# specName: ...`` and the like)."""
    return _HEADER.match(line.strip()) is not None


def provenance_lines(provenance: Provenance) -> list[str]:
    """The header lines Wingman writes for ``provenance``, in order, without line endings."""
    lines: list[str] = []
    if provenance.spec_name:
        lines.append(f'# specName: "{provenance.spec_name}"')
    if provenance.spec_version:
        lines.append(f'# specVersion: "{provenance.spec_version}"')
    if provenance.requested_addons:
        payload = [
            {
                "team": a.team,
                "name": a.name,
                "version": a.version,
                "override_values": dict(a.override_values),
            }
            for a in provenance.requested_addons
        ]
        lines.append(f"# wingmanAddons: {json.dumps(payload, sort_keys=True)}")
    return lines


def with_provenance(body: str, provenance: Provenance) -> str:
    """``body`` with the header for ``provenance`` in front (the header Wingman writes)."""
    header = "\n".join(provenance_lines(provenance))
    return f"{header}\n{body}" if header else body
