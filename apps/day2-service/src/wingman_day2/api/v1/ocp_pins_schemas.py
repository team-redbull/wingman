"""The bodies of an add-on's OCP-version pin writes (ADR-0043's 2026-11-25 amendment).

A write answers like every authoring write: ``AuthoringPlanOut`` for a dry
run, ``AuthoringChangeOut`` for the MR it opened. Edit add-on's body
(``PUT /addons/{team}/{addon}``) carries pin edits too, :class:`OcpVersionsIn`,
written in its one MR (ADR-0043's 2026-12-04 amendment).
"""

from __future__ import annotations

from typing import Any

from pydantic import Field

from wingman_day2.api.v1.schemas import ConfirmedIn, OcpPinIn, _Input
from wingman_day2.domain.ocp_pins import PinChange, PinEdits


class AddPinBody(OcpPinIn):
    """A new pin of the add-on: ``ocp-versions/<version>/`` with its revision and values."""

    confirm_changes: list[str] = Field(default_factory=list)
    expected_digest: str | None = Field(default=None, description="The preview's digest.")
    message: str | None = None


class ChangePinBody(ConfirmedIn):
    """A change of one pin: absent or null fields are unchanged."""

    target_revision: str | None = Field(
        default=None, description="A branch of the chart repo. Absent or null: unchanged."
    )
    values: dict[str, Any] | None = Field(
        default=None, description="Its values.yaml, whole. Absent or null: unchanged; {}: deleted."
    )

    def change(self) -> PinChange:
        """The application's request."""
        return PinChange(target_revision=self.target_revision, values=self.values)


class RemovePinBody(ConfirmedIn):
    """The removal of one pin: every file of its folder, guarded by the read's commit."""


class PinChangeIn(_Input):
    """A change of one pin in Edit add-on's MR: absent or null fields are unchanged."""

    version: str = Field(description="The pin's full OpenShift version: 4.16.27.")
    target_revision: str | None = Field(
        default=None, description="A branch of the chart repo. Absent or null: unchanged."
    )
    values: dict[str, Any] | None = Field(
        default=None, description="Its values.yaml, whole. Absent or null: unchanged; {}: deleted."
    )


class OcpVersionsIn(_Input):
    """Edit add-on's pin edits: one version is added, changed or removed, once."""

    add: list[OcpPinIn] = Field(default_factory=list, description="New pins.")
    change: list[PinChangeIn] = Field(default_factory=list, description="Pins changed.")
    remove: list[str] = Field(default_factory=list, description="Versions whose pin goes.")

    def edits(self) -> PinEdits:
        """The application's request (checked where it is used)."""
        return PinEdits(
            add=tuple(p.spec() for p in self.add),
            change=tuple((c.version, PinChange(c.target_revision, c.values)) for c in self.change),
            remove=tuple(self.remove),
        )
