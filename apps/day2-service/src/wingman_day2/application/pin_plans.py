"""An add-on's OCP-version pins planned into an authoring MR (ADR-0043's amendments).

A pin is ``operators/<chart>/ocp-versions/<version>/`` in the team repo
(``domain.ocp_pins``). Every MR that writes pins plans them here, so each
says and refuses the same: a pin's own MRs (``application.ocp_pins``), a new
add-on's create MR (:func:`plan_new_pins`), and Edit add-on's MR
(``application.team_default``, ADR-0043's 2026-12-04 amendment), which adds,
changes and removes several beside the add-on's own files
(:meth:`PinPlanner.plan_pin_edits`). :class:`PinPlanner` adds a pin's files,
sets its revision in place and replaces its values, or deletes its folder,
each guarded by the commit the caller read (ADR-0006); a revision is checked
against the chart repo the pin's or the add-on's deploy config names.

Two things the platform does that the person must know (the footguns of
``gitops-day2-prod``'s ARCHITECTURE.md §4.4): a fleet default's deploy config
that sets ``targetRevision`` overrides every pin's revision on its scope, and
a pin is read only at its exact version, so a cluster moving to a new one,
z-streams included, falls back to the add-on's revision until that pin
exists. Both are said in the plan (:meth:`PinPlanner.warn_fleet_overrides`,
:meth:`PinPlanner.pin_notes`).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final

from wingman_core.domain.git import FileChange
from wingman_day2.application.authoring.plan import SCOPE_LABELS, AuthoringPlan
from wingman_day2.application.authoring.writer import PlanWriter
from wingman_day2.domain import layout
from wingman_day2.domain.clusters import ClusterRef, DefaultsScope
from wingman_day2.domain.deploy_config import (
    DEFAULT_REVISION,
    PATH,
    REPOURL,
    TARGET_REVISION,
    truthy,
)
from wingman_day2.domain.errors import (
    ChangeRefusedError,
    ChartAlreadyInstalledError,
    ChartNotInstalledError,
)
from wingman_day2.domain.findings import Rule, warning
from wingman_day2.domain.ocp_pins import (
    PinChange,
    PinEdits,
    PinSpec,
    check_revision,
    check_values,
    new_pin_files,
    pin_deploy_config,
    version_key,
)
from wingman_day2.domain.platform import AppSource, TeamPlan
from wingman_day2.domain.yaml_text import edit_mapping_text, same_value

PIN_SCOPES: Final = (DefaultsScope.HOSTED_CLUSTERS, DefaultsScope.MCES, DefaultsScope.UPI)
"""The scopes whose destinations read pins: the hub is version-less."""

MANUAL_SYNC_NOTE: Final = (
    "Leaves that are manual-sync deploy the change only when someone syncs them."
)


async def _check_revision(
    writer: PlanWriter, plan: AuthoringPlan, revision: str, *, repourl: object, chart_path: object
) -> None:
    """Refuse a revision the chart repo has no branch of (warn where it cannot be told)."""
    file = str(layout.ocp_versions_dir(plan.chart))
    where = {"team": plan.team, "chart": plan.chart}
    if not truthy(repourl):
        note = warning(
            Rule.REPOURL_MISSING,
            f"{plan.chart} has no lowercase repourl: Wingman cannot check that its chart repo "
            f"has a branch {revision!r}",
            path=file,
            **where,
        )
        found = [note]
    else:
        found = await writer.check_chart_repo(
            str(repourl), revision, chart_path, file=file, where=where
        )
    plan.findings += [f for f in found if f not in plan.findings]


async def plan_new_pins(
    writer: PlanWriter,
    plan: AuthoringPlan,
    pins: Sequence[PinSpec],
    *,
    repourl: str,
    chart_path: str | None,
) -> None:
    """Add a new add-on's ``pins`` to its create ``plan``, each revision checked."""
    for pin in pins:
        plan.changes += new_pin_files(plan.chart, pin)
        await _check_revision(
            writer, plan, str(pin.target_revision), repourl=repourl, chart_path=chart_path
        )
    if pins:
        plan.notes.append(
            f"operators/{plan.chart}/ocp-versions/ pins it per OCP version "
            f"({', '.join(f'{p.version}: {p.target_revision}' for p in pins)}): a destination "
            "at exactly that version gets that revision and values; every other one the "
            "add-on's own. Each new OCP version needs its pin before day1 moves a cluster "
            "to it, or the cluster falls back to the add-on's revision."
        )


def pin_reach(after: TeamPlan, chart: str, version: str) -> list[ClusterRef]:
    """The destinations that get ``chart`` and run OCP ``version`` exactly: who reads its pin."""
    return sorted(
        {a.ref for a in after.apps if a.chart == chart and a.ocp_version == version},
        key=lambda r: r.id,
    )


def _reach_note(
    plan: AuthoringPlan, reach: Sequence[ClusterRef], version: str, *, removed: bool, revision: str
) -> str:
    """Who reads the pin for ``version`` (or read it, for one removed)."""
    chart, team = plan.chart, plan.team
    names = ", ".join(r.name for r in reach)
    if removed:
        return (
            f"The {len(reach)} destination(s) of {team} at OCP {version} that get {chart} "
            f"({names or 'none today'}) go back to the add-on's revision ({revision}) and its "
            "Sig values."
        )
    if reach:
        return (
            f"operators/{chart}/ocp-versions/{version}/ is read by every destination of {team} "
            f"that gets {chart} and runs OCP {version} exactly: {len(reach)} today ({names}). "
            "Its targetRevision wins over the add-on's unless a fleet default's deploy config "
            "or a cluster's own folder sets one; its values sit above the Sig values, below "
            "every other layer."
        )
    return (
        f"No destination that gets {chart} runs OCP {version} today: the pin applies to each "
        f"one that moves to {version}. Merge it before day1 moves a cluster's mastertag there, "
        "or the cluster falls back to the add-on's revision until it exists."
    )


class PinPlanner(PlanWriter):
    """Plans an add-on's pins into an authoring MR: their files, checks, warnings and notes."""

    async def plan_pin_add(self, plan: AuthoringPlan, pin: PinSpec) -> None:
        """Add ``pin`` (checked) as ``ocp-versions/<v>/``; 409 when that folder exists."""
        folder = layout.ocp_version_dir(plan.chart, pin.version)
        if plan.state.repo.tree.is_dir(folder):
            raise ChartAlreadyInstalledError(
                f"{plan.chart} has a pin for OCP {pin.version} already ({folder}/): change it "
                "instead",
                details={"rule": "pin-exists", "path": str(folder), "version": pin.version},
            )
        plan.changes += new_pin_files(plan.chart, pin)
        await self._check(plan, pin.version, str(pin.target_revision))

    async def plan_pin_change(
        self, plan: AuthoringPlan, version: str, change: PinChange, last_commit_id: str | None
    ) -> None:
        """Change the pin for ``version`` (a full one): its revision in place, its values whole.

        The deploy config is edited in place (its comments and other keys
        kept); the values file is replaced whole, and deleted when emptied. A
        change that would leave the folder empty is refused (``pin-empty``).
        """
        await self._require_pin(plan, version, last_commit_id)
        folder = layout.ocp_version_dir(plan.chart, version)
        if change.target_revision is not None:
            revision = check_revision(change.target_revision)
            await self._set_revision(plan, version, revision, last_commit_id)
            await self._check(plan, version, revision)
        if change.values is not None:
            await self.plan_values(
                plan,
                folder.child(layout.VALUES_FILE),
                check_values(change.values),
                last_commit_id,
                delete_when_empty=True,
            )
        if not plan.tree.is_dir(folder):
            raise ChangeRefusedError(
                f"{folder}/ would hold neither a revision nor values, which is no pin: remove it "
                "instead",
                details={"rule": "pin-empty", "path": str(folder)},
            )

    async def plan_pin_remove(
        self, plan: AuthoringPlan, version: str, last_commit_id: str | None
    ) -> None:
        """Delete every file of the pin for ``version`` (a full one), each guarded."""
        await self._require_pin(plan, version, last_commit_id)
        for path in plan.state.repo.tree.files_under(layout.ocp_version_dir(plan.chart, version)):
            file = await self._sigs.read(plan.state.team, path)
            plan.previous[str(path)] = file.content if file else ""
            plan.changes.append(
                FileChange.delete(
                    path, last_commit_id=last_commit_id or (file.last_commit_id if file else None)
                )
            )

    async def plan_pin_edits(
        self, plan: AuthoringPlan, edits: PinEdits, last_commit_id: str | None
    ) -> dict[str, bool]:
        """Plan ``edits`` (checked): new pins, changes, then removals, each guarded.

        Returns the versions whose files change, oldest first, and whether
        each one's pin goes: a change that sets what the pin holds already
        writes nothing.
        """
        for pin in edits.add:
            await self.plan_pin_add(plan, pin)
        for version, change in edits.change:
            await self.plan_pin_change(plan, version, change, last_commit_id)
        for version in edits.remove:
            await self.plan_pin_remove(plan, version, last_commit_id)
        return {
            version: removed
            for version, removed in edits.versions.items()
            if any(
                c.path.is_within(layout.ocp_version_dir(plan.chart, version)) for c in plan.changes
            )
        }

    async def warn_fleet_overrides(self, plan: AuthoringPlan) -> None:
        """Warn of each fleet default whose deploy config sets a revision over every pin."""
        name = layout.deploy_config_name(plan.chart)
        for scope in PIN_SCOPES:
            path = layout.defaults_dir(scope).child(plan.chart, name)
            doc = await self.doc(plan, path, after=True, strict=False)
            if truthy(doc.get(TARGET_REVISION)):
                plan.findings.append(
                    warning(
                        Rule.FLEET_PIN_OVERRIDES_OCP_VERSIONS,
                        f"{path} sets targetRevision {doc[TARGET_REVISION]!r}, which overrides "
                        f"every ocp-versions/ pin: on {SCOPE_LABELS[scope]} a pin's revision "
                        "does nothing (its values still apply). Remove targetRevision from "
                        "the fleet default for the pins to take effect there",
                        team=plan.team,
                        chart=plan.chart,
                        path=str(path),
                    )
                )

    async def pin_notes(
        self, plan: AuthoringPlan, after: TeamPlan, versions: Mapping[str, bool]
    ) -> list[str]:
        """Who reads each pin (``versions``: each one, and whether it goes) and who does not.

        Then the versions the add-on runs on with no pin, and the clusters whose
        own folder pins a revision the pin's does not reach.
        """
        chart = plan.chart
        team_doc = await self.doc(
            plan, layout.operators_dir(chart).child(layout.deploy_config_name(chart)), after=True
        )
        revision = str(team_doc.get(TARGET_REVISION) or DEFAULT_REVISION)
        notes = [
            _reach_note(plan, pin_reach(after, chart, v), v, removed=removed, revision=revision)
            for v, removed in versions.items()
        ]
        pinned = set(plan.tree.subdirs(layout.ocp_versions_dir(chart)))
        unpinned = sorted(
            {
                a.ocp_version
                for a in after.apps
                if a.chart == chart and a.ocp_version and a.ocp_version not in pinned
            },
            key=version_key,
        )
        if pinned and unpinned:
            notes.append(
                f"{chart} also runs on OCP {', '.join(unpinned)}, with no pin: there it gets "
                f"the add-on's revision ({revision}), and the lints warn about each such "
                "destination (ocp-version-pin-missing)."
            )
        for version, removed in versions.items():
            own = [] if removed else await self._emergency_pins(plan, after, version)
            if own:
                notes.append(
                    f"{', '.join(own)} pin their own targetRevision (an emergency pin): the "
                    f"revision of the pin for OCP {version} does not reach them, its values do."
                )
        return notes

    # ── each step ───────────────────────────────────────────────────────────

    async def _require_pin(
        self, plan: AuthoringPlan, version: str, last_commit_id: str | None
    ) -> None:
        """404 for a pin that is not there; 409 for one deleted since the caller's read."""
        folder = layout.ocp_version_dir(plan.chart, version)
        if plan.state.repo.tree.is_dir(folder):
            return
        for name in (layout.deploy_config_name(plan.chart), layout.VALUES_FILE):
            await self.refuse_if_deleted(plan, folder.child(name), last_commit_id)
        raise ChartNotInstalledError(
            f"{plan.chart} has no pin for OCP {version} ({folder}/)",
            details={"rule": "pin-unknown", "team": plan.team, "version": version},
        )

    async def _set_revision(
        self, plan: AuthoringPlan, version: str, revision: str, last_commit_id: str | None
    ) -> None:
        """Set the pin's ``targetRevision`` in place, or write its deploy config."""
        path = layout.ocp_version_dir(plan.chart, version).child(
            layout.deploy_config_name(plan.chart)
        )
        tree = plan.state.repo.tree
        file = await self._sigs.read(plan.state.team, path) if tree.is_file(path) else None
        if file is None:
            await self.refuse_if_deleted(plan, path, last_commit_id)
            plan.changes.append(FileChange.create(path, pin_deploy_config(revision)))
            return
        doc = await self.doc(plan, path, after=False)
        new = {**doc, TARGET_REVISION: revision}
        if not same_value(new, doc):
            text = edit_mapping_text(file.content, new, path=str(path))
            self.write(plan, path, text, file, last_commit_id)

    async def _check(self, plan: AuthoringPlan, version: str, revision: str) -> None:
        """Check ``revision`` against the chart repo the pin's own or the add-on's config names.

        The add-on's config as the MR leaves it: an edit that moves its repourl
        checks the pins it writes against the new repo.
        """
        name = layout.deploy_config_name(plan.chart)
        team_doc = await self.doc(plan, layout.operators_dir(plan.chart).child(name), after=True)
        pin_path = layout.ocp_version_dir(plan.chart, version).child(name)
        pin_doc = await self.doc(plan, pin_path, after=True)
        repourl = pin_doc.get(REPOURL) or team_doc.get(REPOURL)
        chart_path = pin_doc.get(PATH) or team_doc.get(PATH)
        await _check_revision(self, plan, revision, repourl=repourl, chart_path=chart_path)

    async def _emergency_pins(
        self, plan: AuthoringPlan, after: TeamPlan, version: str
    ) -> list[str]:
        """The destinations at ``version`` whose own folder pins the chart's revision."""
        found = []
        for app in after.apps:
            if app.chart != plan.chart or app.ocp_version != version:
                continue
            if app.source is not AppSource.CLUSTER:
                continue
            path = app.folder.child(layout.deploy_config_name(plan.chart))
            if truthy((await self.doc(plan, path, after=True, strict=False)).get(TARGET_REVISION)):
                found.append(app.ref.name)
        return sorted(found)
