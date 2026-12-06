"""Fleet defaults: make one, adopting its clusters' own folders, and say what it reaches.

A default's MR may delete or change what destinations deploy; the clusters
that had the chart in their own folder move into it (``adoption``), and an
``exclusions.yaml`` entry that would delete one of their apps goes too
(ADR-0053).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import replace
from enum import Enum
from typing import Final, Literal

from wingman_core.domain.git import FileChange
from wingman_day2.application.authoring.adoption import adopt
from wingman_day2.application.authoring.plan import (
    SCOPE_LABELS,
    SCOPE_NOUNS,
    AuthoringPlan,
    Effect,
    fleet_apps,
)
from wingman_day2.application.authoring.writer import PlanWriter
from wingman_day2.domain import layout
from wingman_day2.domain.clusters import ClusterKind, DefaultsScope
from wingman_day2.domain.deploy_config import SYNC_POLICY, leaf_application
from wingman_day2.domain.errors import ChartAlreadyInstalledError
from wingman_day2.domain.exclusions import set_excluded
from wingman_day2.domain.findings import Rule, warning
from wingman_day2.domain.merge import merge_values
from wingman_day2.domain.platform import TeamPlan, scope_exclusions
from wingman_day2.domain.sync_policy import SyncSettings, policy_override, sync_settings
from wingman_day2.domain.yaml_text import dump_yaml
from wingman_day2.domain.yaml_values import dump_values


class _Unset(Enum):
    UNSET = "unset"


UNSET: Final = _Unset.UNSET
"""A field the request left out: leave it as it is."""

type Unset = Literal[_Unset.UNSET]


async def plan_default(
    writer: PlanWriter,
    plan: AuthoringPlan,
    scope: DefaultsScope,
    *,
    values: Mapping[str, object],
    sync: SyncSettings | None,
) -> None:
    """Add a new fleet default of the plan's chart on ``scope``; adopt its clusters' folders."""
    chart = plan.chart
    base = plan.state.repo.tree
    fleet = layout.defaults_dir(scope).child(chart)
    if base.is_dir(fleet):
        raise ChartAlreadyInstalledError(
            f"{chart} is a fleet default on {SCOPE_LABELS[scope]} already ({fleet}/); edit it "
            "instead",
            details={"rule": "default-exists", "path": str(fleet)},
        )
    name = layout.deploy_config_name(chart)
    fleet_doc: dict[str, object] = {}
    if sync is not None:
        team_doc = await writer.doc(plan, layout.operators_dir(chart).child(name), after=True)
        override = policy_override([team_doc], sync.checked())
        if override:
            fleet_doc[SYNC_POLICY] = override
    plan.changes.append(FileChange.create(fleet.child(layout.VALUES_FILE), dump_values(values)))
    if fleet_doc:
        plan.changes.append(FileChange.create(fleet.child(name), dump_yaml(fleet_doc)))
    exclusions = (
        scope_exclusions(plan.state.repo, scope) if scope is not DefaultsScope.HUB else None
    )
    listed = set(exclusions.names(chart)) if exclusions else set()
    for destination in plan.state.plan.destinations:
        ref = destination.ref
        if ref.kind is ClusterKind.HUB or ref.defaults_scope is not scope:
            continue
        if base.is_dir(layout.chart_dir(ref, chart)):
            adoption = await adopt(writer, plan, destination, fleet)
            if ref.exclusion_key in listed:
                adoption = replace(adoption, exclusion_removed=True)
            plan.adopted.append(adoption)
    await _drop_stale_entries(writer, plan, scope)


async def _drop_stale_entries(
    writer: PlanWriter, plan: AuthoringPlan, scope: DefaultsScope
) -> None:
    """Remove the ``exclusions.yaml`` entries that would delete an adopted cluster's app.

    Until the default exists, an entry for its chart is inert (and a lint
    error: it names no chart folder). Once the folder is there it excludes
    the cluster, and the cluster's own folder is gone with the move: its
    app would be deleted and its workload orphaned. The cluster asked for
    nothing of the kind, and the entry is stale, so it goes in the same
    commit; the cluster is listed for confirmation (ADR-0053).
    """
    stale = {a.ref.exclusion_key or "" for a in plan.adopted if a.exclusion_removed}
    if not stale:
        return
    path = layout.exclusions_file(scope)
    file = await writer.read(plan, path)
    if file is None:
        return
    exclusions = scope_exclusions(plan.state.repo, scope)
    names = [n for n in (exclusions.names(plan.chart) if exclusions else ()) if n not in stale]
    text = set_excluded(file.content, plan.chart, names, path=str(path))
    if text is not None and text != file.content:
        writer.write(plan, path, text, file, None)
    plan.notes.append(
        f"{path} names {', '.join(sorted(stale))} for {plan.chart}: an entry that does "
        "nothing today (there is no default to exclude from) and that would delete the app "
        "of each once the default exists, because its own folder moves into the default. "
        "The entry goes in this MR, so each keeps its Application."
    )


async def fleet_reach(
    writer: PlanWriter,
    plan: AuthoringPlan,
    after: TeamPlan,
    scope: DefaultsScope,
    *,
    new_default: bool = True,
) -> None:
    """Fill ``plan.reach`` with the default's destinations, and say what the merge does."""
    apps = fleet_apps(after, plan.chart, scope)
    plan.reach = [a.ref for a in apps]
    label = SCOPE_LABELS[scope]
    project = plan.state.team.project.path_with_namespace
    if not apps:
        plan.notes.append(
            f"{project} registers no {SCOPE_NOUNS[scope]} yet: the default deploys to each "
            "one once the team has a folder for it."
        )
        return
    leaves = []
    for app in apps:
        docs = [
            (str(x.path), await writer.doc(plan, x.path, after=True))
            for x in app.deploy_config_layers
        ]
        merged = merge_values({}, docs).values
        leaves.append(leaf_application(merged, team=plan.team, chart=plan.chart, ref=app.ref))
    auto = sum(1 for leaf in leaves if leaf.auto_sync)
    verb = "generates" if new_default else "updates"
    names = sorted({leaf.name for leaf in leaves})
    leaf_name = names[0] if len(names) == 1 else f"{plan.team}-<cluster>-{plan.chart}-deploy"
    where = (
        "the hub"
        if scope is DefaultsScope.HUB
        else f"the {len(apps)} {SCOPE_NOUNS[scope]} {project} registers "
        f"({', '.join(a.ref.name for a in apps)}), on each one's ArgoCD"
    )
    plan.notes.append(
        f"After the merge, ArgoCD {verb} {leaf_name} on {where}. "
        + (
            "They sync by themselves (auto-sync)."
            if auto == len(leaves)
            else "They are manual-sync: nothing deploys until someone syncs each one in "
            "ArgoCD (Wingman has no ArgoCD access yet)."
            if auto == 0
            else f"{auto} of them sync by themselves; the others wait for a manual sync."
        )
    )
    if plan.excluded:
        plan.notes.append(
            f"{layout.exclusions_file(scope)} keeps it off "
            f"{', '.join(r.name for r in plan.excluded)}."
        )
    removed = [i for i in plan.impact if i.effect is Effect.REMOVED]
    if plan.adopted:
        plan.notes.append(
            f"{len(plan.adopted)} of them had {plan.chart} in their own folder: those folders "
            "move into the default in this MR (a non-empty values.yaml becomes "
            f"defaults/{scope}/{plan.chart}/values-<cluster>.yaml), so their Applications keep "
            "their names and ArgoCD neither deletes nor re-creates them."
            + ("" if removed else " Nothing is orphaned.")
        )
    settings = {sync_settings(leaf.sync_policy) for leaf in leaves}
    if len(settings) > 1:
        plan.findings.append(
            warning(
                Rule.SYNC_DIFFERS,
                f"{plan.chart}'s sync options differ between destinations of {label}: an "
                "OCP-version pin or a cluster's own deploy config sets them for some",
                team=plan.team,
                chart=plan.chart,
            )
        )
