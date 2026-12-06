"""An add-on's OCP-version pins: added, changed and removed by merge request (ADR-0043).

A pin is ``operators/<chart>/ocp-versions/<version>/`` in the team repo
(``domain.ocp_pins``): the chart revision and values of the add-on on every
destination that runs OCP ``<version>`` exactly. Each write here is one MR of
the add-on's own folder, in the authoring conventions: label and footer action
``update-default``, titled ``[Wingman/Day2] Update addon <team>/<chart>
OCP-version pin <version>[ (new: <revision>)| (removed)]``. Like every
authoring write it is refused first for a team that has not given Wingman
write access, checked as the platform would render it, measured on every
app of the chart (the destinations at that version change), confirmed
against its preview's digest, and guarded by the commit the pin was read at
(ADR-0006). What each pin write plans, checks, warns and notes is
``application.pin_plans``, shared with every other MR that writes pins.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from wingman_core.domain.mr_conventions import Repo, ResourceType, Verb, mr_title
from wingman_core.domain.users import User
from wingman_day2.application.authoring.plan import Action, AuthoringPlan, AuthoringResult
from wingman_day2.application.pin_plans import MANUAL_SYNC_NOTE, PinPlanner, pin_reach
from wingman_day2.application.topology import Topology
from wingman_day2.domain import layout
from wingman_day2.domain.errors import ChangeRefusedError, UnknownChartError
from wingman_day2.domain.ocp_pins import PinChange, PinSpec, check_ocp_version, check_pin

__all__ = ["OcpPinService", "PinChange"]


@dataclass(frozen=True, slots=True)
class _Request:
    """How a write was asked: by whom, the preview it confirms, its note, and if a dry run."""

    user: User
    confirm_changes: Sequence[str]
    expected_digest: str | None
    message: str | None
    dry_run: bool


class OcpPinService(PinPlanner):
    """Plan and open the MRs that add, change and remove an add-on's OCP-version pins."""

    async def add(
        self,
        team: str,
        chart: str,
        pin: PinSpec,
        user: User,
        *,
        confirm_changes: Sequence[str] = (),
        expected_digest: str | None = None,
        dry_run: bool = False,
        message: str | None = None,
    ) -> AuthoringResult:
        """Plan, and unless ``dry_run`` open, the MR adding ``ocp-versions/<v>/`` to the add-on."""
        request = _Request(user, confirm_changes, expected_digest, message, dry_run)
        topology, plan = await self._start(team, chart)
        pin = check_pin(pin)
        await self.plan_pin_add(plan, pin)
        return await self._finish(
            topology, plan, pin.version, f"(new: {pin.target_revision})", request
        )

    async def change(
        self,
        team: str,
        chart: str,
        version: str,
        change: PinChange,
        user: User,
        *,
        last_commit_id: str | None = None,
        confirm_changes: Sequence[str] = (),
        expected_digest: str | None = None,
        dry_run: bool = False,
        message: str | None = None,
    ) -> AuthoringResult:
        """Plan, and unless ``dry_run`` open, the MR changing a pin's revision or values.

        The deploy config is edited in place (its comments and other keys
        kept); the values file is replaced whole, and deleted when emptied.
        """
        request = _Request(user, confirm_changes, expected_digest, message, dry_run)
        topology, plan = await self._start(team, chart)
        version = check_ocp_version(version)
        await self.plan_pin_change(plan, version, change, last_commit_id)
        if not plan.changes:
            folder = layout.ocp_version_dir(chart, version)
            raise ChangeRefusedError(
                f"nothing to change: {folder}/ already holds this", details={"rule": "no-change"}
            )
        return await self._finish(topology, plan, version, "", request)

    async def remove(
        self,
        team: str,
        chart: str,
        version: str,
        user: User,
        *,
        last_commit_id: str | None = None,
        confirm_changes: Sequence[str] = (),
        expected_digest: str | None = None,
        dry_run: bool = False,
        message: str | None = None,
    ) -> AuthoringResult:
        """Plan, and unless ``dry_run`` open, the MR deleting ``ocp-versions/<v>/``, guarded."""
        request = _Request(user, confirm_changes, expected_digest, message, dry_run)
        topology, plan = await self._start(team, chart)
        version = check_ocp_version(version)
        await self.plan_pin_remove(plan, version, last_commit_id)
        return await self._finish(topology, plan, version, "(removed)", request)

    # ── shared ──────────────────────────────────────────────────────────────

    async def _start(self, team: str, chart: str) -> tuple[Topology, AuthoringPlan]:
        topology = await self._topology.load()
        state = topology.team(team)
        await self._access.require_write(state.team)
        if not state.repo.tree.is_dir(layout.operators_dir(chart)):
            raise UnknownChartError(
                f"team {team} has no operators/{chart}/: a pin belongs to an add-on of the "
                "team's catalog",
                details={"team": team, "chart": chart},
            )
        return topology, AuthoringPlan(state, Action.UPDATE_DEFAULT, chart, None)

    async def _finish(
        self, topology: Topology, plan: AuthoringPlan, version: str, extra: str, request: _Request
    ) -> AuthoringResult:
        after = await self.validate(topology, plan)
        await self.warn_fleet_overrides(plan)
        plan.reach = pin_reach(after, plan.chart, version)
        plan.notes += await self.pin_notes(plan, after, {version: extra == "(removed)"})
        plan.notes.append(MANUAL_SYNC_NOTE)
        plan.title = mr_title(
            Repo.DAY2,
            Verb.UPDATE,
            ResourceType.ADDON,
            f"{plan.team}/{plan.chart}",
            f"OCP-version pin {version}" + (f" {extra}" if extra else ""),
        )
        self.confirm(
            plan, request.confirm_changes, request.expected_digest, dry_run=request.dry_run
        )
        return await self.finish(plan, request.user, request.message, dry_run=request.dry_run)
