"""The body of ``/clusters/{name}/flavor-addons``: what the cluster's flavor lists (ADR-0075)."""

from __future__ import annotations

from pydantic import BaseModel

from wingman_day1.application.flavor_addons import FlavorAddons
from wingman_day1.domain.addons import RequestedAddon


class FlavorAddonOut(BaseModel):
    """One add-on the flavor lists, matched by ``team/name`` (ADR-0016)."""

    team: str
    name: str
    version: str
    """The version the flavor names; the cluster may run another (ADR-0025)."""

    @classmethod
    def of(cls, addon: RequestedAddon) -> FlavorAddonOut:
        """From the domain."""
        return cls(team=addon.team, name=addon.name, version=addon.version)


class FlavorAddonsOut(BaseModel):
    """The flavor a cluster's header names, at its version, and the add-ons it lists."""

    cluster: str
    flavor: str | None
    """``null``: the cluster follows no flavor, so no add-on is its flavor's."""
    version: str | None
    addons: list[FlavorAddonOut] | None
    """``null`` when they cannot be read; ``error`` says why (never an empty list then)."""
    error: str | None

    @classmethod
    def of(cls, found: FlavorAddons) -> FlavorAddonsOut:
        """From the domain."""
        return cls(
            cluster=found.ref.name,
            flavor=found.flavor,
            version=found.version,
            addons=None if found.addons is None else [FlavorAddonOut.of(a) for a in found.addons],
            error=found.error,
        )
