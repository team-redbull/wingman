"""Edit add-on: ``operators/<chart>/``, its config, Sig values and pins, in one MR (ADR-0043).

The API calls it the team default (``PUT /api/day2/addons/{team}/{addon}``,
the action ``update-default``); people call it the add-on, and its values the
Sig values (ADR-0043's 2026-11-13 amendment). The deploy config
``operators/<chart>/<chart>.yaml`` is edited in place: only the keys that
change are rewritten, comments and untouched lines kept
(``domain.yaml_text``); ``values.yaml`` is replaced whole. The add-on's
OCP-version pins (``ocp-versions/<version>/``) are added, changed and removed
in the same MR (ADR-0043's 2026-12-04 amendment), planned, refused and noted
as a pin's own MR plans them (``application.pin_plans``).

Like every authoring write it is refused first for a team that has not given
Wingman write access, checked as the platform would render it, measured on
every app of the chart, confirmed against its preview's digest (ADR-0053),
and guarded by the commit the add-on was read at (ADR-0006, ADR-0035: the
repo's commit at that read, so it guards each pin's files too). A dry run
plans everything and opens nothing.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Final

from wingman_core.domain.mr_conventions import Repo, ResourceType, Verb, mr_title
from wingman_core.domain.users import User
from wingman_day2.application.pin_plans import MANUAL_SYNC_NOTE, PinPlanner
from wingman_day2.application.plan_writer import (
    Action,
    AuthoringPlan,
    AuthoringResult,
    Effect,
)
from wingman_day2.domain import layout
from wingman_day2.domain.deploy_config import (
    DEFAULT_PATH,
    DEFAULT_REVISION,
    IGNORE_DIFFERENCES,
    PATH,
    PROJECT_NAMESPACE,
    REPOURL,
    SYNC_POLICY,
    TARGET_REVISION,
    check_ignore_differences,
    check_namespace,
    miscased_repourl_keys,
    truthy,
)
from wingman_day2.domain.errors import ChangeRefusedError, UnknownChartError
from wingman_day2.domain.findings import Rule
from wingman_day2.domain.ocp_pins import PinEdits, check_pin_edits
from wingman_day2.domain.sync_policy import SyncSettings, full_policy
from wingman_day2.domain.yaml_text import dump_yaml, edit_mapping_text, same_value
from wingman_day2.domain.yaml_values import parse_values

EDITABLE_KEYS: Final = (REPOURL, TARGET_REVISION, PATH, PROJECT_NAMESPACE, IGNORE_DIFFERENCES)
"""The team-default deploy-config keys an edit may set (sync options go separately)."""


@dataclass(frozen=True, slots=True)
class TeamDefaultEdit:
    """An edit of ``operators/<chart>/``: keys it sets (``None`` removes), sync, values, pins."""

    keys: Mapping[str, object | None] = field(default_factory=dict)
    sync: SyncSettings | None = None
    values: Mapping[str, object] | None = None
    pins: PinEdits = field(default_factory=PinEdits)
    last_commit_id: str | None = None


def _repourl(new: dict[str, object], renames: dict[str, str], value: object) -> object:
    """``repourl`` as set, a miscased ``repoUrl`` renamed to it (``renames``) and the rest gone."""
    if value is None or not str(value).strip():
        raise ChangeRefusedError(
            "repourl cannot be removed: the platform needs it to find the chart",
            details={"rule": str(Rule.REPOURL_MISSING)},
        )
    miscased = miscased_repourl_keys(new)
    if miscased and REPOURL not in new:
        renames[miscased[0]] = REPOURL
        renamed = {(REPOURL if k == miscased[0] else k): v for k, v in new.items()}
        new.clear()
        new.update(renamed)
        miscased = miscased[1:]
    for stray in miscased:
        new.pop(stray, None)
    return str(value).strip()


def _checked(key: str, value: object) -> object:
    """``value`` for ``key`` as written: checked, and ``None`` where it is the default."""
    if key == PROJECT_NAMESPACE:
        check_namespace(value)
    if key == IGNORE_DIFFERENCES:
        check_ignore_differences(value)
    if key == TARGET_REVISION and value == DEFAULT_REVISION:
        return None
    if key == PATH and value is not None and str(value).strip("/") in ("", DEFAULT_PATH):
        return None
    return value


def _edited_deploy(
    doc: Mapping[str, object], edit: TeamDefaultEdit
) -> tuple[dict[str, object], dict[str, str]]:
    """The deploy config after ``edit``, and the miscased keys renamed to ``repourl``."""
    unknown = sorted(set(edit.keys) - set(EDITABLE_KEYS))
    if unknown:
        raise ChangeRefusedError(
            f"{unknown[0]} is not a key Wingman edits", details={"rule": "key-not-editable"}
        )
    new = dict(doc)
    renames: dict[str, str] = {}
    for key, asked in edit.keys.items():
        value = _checked(key, _repourl(new, renames, asked) if key == REPOURL else asked)
        # An empty value removes the key: ArgoCD reads `ignoreDifferences: []` as none too.
        if value is None or value == "" or value == []:
            new.pop(key, None)
        else:
            new[key] = value
    if edit.sync is not None:
        policy = full_policy(edit.sync.checked(), new.get(SYNC_POLICY))
        if policy:
            new[SYNC_POLICY] = policy
        else:
            new.pop(SYNC_POLICY, None)
    return new, renames


class TeamDefaultService(PinPlanner):
    """Plan and open the MR that edits an add-on of a team's catalog (Edit add-on)."""

    async def update(
        self,
        team: str,
        chart: str,
        edit: TeamDefaultEdit,
        user: User,
        *,
        dry_run: bool = False,
        message: str | None = None,
        confirm_changes: Sequence[str] = (),
        expected_digest: str | None = None,
    ) -> AuthoringResult:
        """Plan, and unless ``dry_run`` open, the MR editing ``operators/<chart>/``.

        Titled ``Update addon <team>/<chart> Sig values`` when the add-on's own
        files change, ``... OCP-version pins`` when only pins do, and ``... Sig
        values and OCP-version pins`` for both (ADR-0007: a title parses up to
        the resource name). Nothing to change is refused only when neither the
        add-on's files nor any pin would change.
        """
        topology = await self._topology.load()
        state = topology.team(team)
        await self._access.require_write(state.team)
        folder = layout.operators_dir(chart)
        if not state.repo.tree.is_dir(folder):
            raise UnknownChartError(
                f"team {team} has no operators/{chart}/", details={"team": team, "chart": chart}
            )
        pins = check_pin_edits(edit.pins)
        plan = AuthoringPlan(state, Action.UPDATE_DEFAULT, chart, None)
        new = await self._plan_deploy(plan, edit)
        if edit.values is not None:
            await self.plan_values(
                plan, folder.child(layout.VALUES_FILE), edit.values, edit.last_commit_id
            )
        addon = bool(plan.changes)
        pinned = await self.plan_pin_edits(plan, pins, edit.last_commit_id)
        if not plan.changes:
            raise ChangeRefusedError(
                f"nothing to change: operators/{chart}/ already holds this",
                details={"rule": "no-change"},
            )
        after = await self.validate(topology, plan)
        plan.reach = sorted({a.ref for a in after.apps if a.chart == chart}, key=lambda r: r.id)
        if pinned:
            await self.warn_fleet_overrides(plan)
        plan.notes += [_addon_note(plan, new, edit)] if addon else []
        plan.notes += await self.pin_notes(plan, after, pinned)
        plan.notes += [] if addon else [MANUAL_SYNC_NOTE]
        what = [*(["Sig values"] if addon else []), *(["OCP-version pins"] if pinned else [])]
        plan.title = mr_title(
            Repo.DAY2, Verb.UPDATE, ResourceType.ADDON, f"{team}/{chart}", " and ".join(what)
        )
        self.confirm(plan, confirm_changes, expected_digest, dry_run=dry_run)
        return await self.finish(plan, user, message, dry_run=dry_run)

    async def _plan_deploy(self, plan: AuthoringPlan, edit: TeamDefaultEdit) -> dict[str, object]:
        """Edit ``<chart>.yaml`` in place (when the edit changes it); its content after."""
        chart, team = plan.chart, plan.team
        path = layout.operators_dir(chart).child(layout.deploy_config_name(chart))
        tree = plan.state.repo.tree
        file = await self._sigs.read(plan.state.team, path) if tree.is_file(path) else None
        if file is None:
            await self.refuse_if_deleted(plan, path, edit.last_commit_id)
        old_text = file.content if file else ""
        doc, problem = parse_values(old_text, path=str(path))
        if problem is not None:
            raise ChangeRefusedError(
                f"{problem.message} ({path}): fix it by hand first",
                details={"rule": str(Rule.YAML_INVALID), "path": str(path)},
            )
        new, renames = _edited_deploy(doc, edit)
        if {REPOURL, TARGET_REVISION, PATH} & set(edit.keys) and truthy(new.get(REPOURL)):
            plan.findings += await self.check_chart_repo(
                str(new[REPOURL]),
                new.get(TARGET_REVISION),
                new.get(PATH),
                file=str(path),
                where={"team": team, "chart": chart},
            )
        if not same_value(new, doc):
            text = (
                edit_mapping_text(old_text, new, path=str(path), renames=renames)
                if file
                else dump_yaml(new)
            )
            self.write(plan, path, text, file, edit.last_commit_id)
        return new


def _addon_note(plan: AuthoringPlan, new: Mapping[str, object], edit: TeamDefaultEdit) -> str:
    """Who inherits the add-on's deploy config and Sig values, and what moves."""
    changed = sum(1 for i in plan.impact if i.effect is Effect.CHANGED)
    return (
        f"Destinations that get {plan.chart} from {plan.team} inherit these Sig values and "
        "deploy config unless an OCP-version pin, a fleet default or their own folder sets the "
        f"same key: {len(plan.reach)} destination(s) get {plan.chart} today, and what "
        f"{changed} of them deploy changes (listed key by key). "
        + (
            f"targetRevision moves to {new.get(TARGET_REVISION) or DEFAULT_REVISION} on every "
            "one that does not pin it. "
            if TARGET_REVISION in edit.keys
            else ""
        )
        + "Leaves that are manual-sync deploy the change only when someone syncs them."
    )
