"""A hosted cluster's flavor add-ons, as day1 answers them (ADR-0075, point 9).

A flavor's add-ons stay on its clusters: removing one of them from a cluster
of that flavor is refused, and the flavor is where it goes. Day1 knows a
cluster's flavor and version (its file's header, ADR-0012, ADR-0044) and what
the flavor lists at that version; day2 asks it (``ports.Day1Flavors``). An
add-on is matched by ``team/name``, as drift matches them (ADR-0016): day2's
team and chart. ``addons`` is ``None`` when day1 cannot read them, and then
nothing is known: never "none" (ADR-0004).
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class FlavorAddons:
    """The flavor a cluster follows, at the version it is on, and the add-ons it lists."""

    cluster: str
    flavor: str | None = None
    """``None``: the cluster follows no flavor, so no add-on of it is a flavor's."""
    version: str | None = None
    addons: frozenset[tuple[str, str]] | None = frozenset()
    """``(team, chart)`` of each; ``None`` when day1 could not read them (``error``)."""
    error: str | None = None

    @property
    def flavor_label(self) -> str:
        """``gold v3``: the flavor and the version the cluster is on."""
        return f"{self.flavor} v{self.version}" if self.version else f"{self.flavor}"

    def lists(self, team: str, chart: str) -> bool:
        """Whether the flavor lists ``team/chart`` (``False`` when unknown: ask ``addons``)."""
        return self.addons is not None and (team, chart) in self.addons
