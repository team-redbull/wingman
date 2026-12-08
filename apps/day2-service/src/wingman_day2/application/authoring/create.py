"""Create: a new add-on in a team's catalog, with its pins and a fleet default if asked."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field

from wingman_day2.application.authoring.plan import AuthoringPlan, Effect
from wingman_day2.domain.clusters import DefaultsScope
from wingman_day2.domain.deploy_config import (
    DEFAULT_PATH,
    DEFAULT_REVISION,
    IGNORE_DIFFERENCES,
    PATH,
    PROJECT_NAMESPACE,
    REPOURL,
    SYNC_POLICY,
    TARGET_REVISION,
)
from wingman_day2.domain.ocp_pins import PinSpec
from wingman_day2.domain.sync_policy import SyncSettings, full_policy


@dataclass(frozen=True, slots=True)
class NewAddon:
    """A new add-on for a team's catalog, optionally a fleet default at once."""

    team: str
    chart: str
    repourl: str
    sync: SyncSettings
    target_revision: str | None = None
    path: str | None = None
    project_namespace: str | None = None
    ignore_differences: list[object] | None = None
    values: Mapping[str, object] = field(default_factory=dict)
    default_scope: DefaultsScope | None = None
    default_values: Mapping[str, object] = field(default_factory=dict)
    pins: tuple[PinSpec, ...] = ()
    confirm_changes: tuple[str, ...] = ()


def new_deploy_config(spec: NewAddon) -> dict[str, object]:
    """The ``<chart>.yaml`` of a new add-on: only the keys that are set, lowercase ``repourl``."""
    doc: dict[str, object] = {REPOURL: spec.repourl.strip()}
    if spec.target_revision and spec.target_revision != DEFAULT_REVISION:
        doc[TARGET_REVISION] = spec.target_revision
    if spec.path and spec.path.strip("/") not in ("", DEFAULT_PATH):
        doc[PATH] = spec.path.strip("/")
    if spec.project_namespace:
        doc[PROJECT_NAMESPACE] = spec.project_namespace
    policy = full_policy(spec.sync)
    if policy:
        doc[SYNC_POLICY] = policy
    if spec.ignore_differences:
        doc[IGNORE_DIFFERENCES] = list(spec.ignore_differences)
    return doc


def catalog_note(plan: AuthoringPlan, sync: SyncSettings) -> str:
    """What the merge puts in the team's catalog, and what it changes on clusters, if anything."""
    project = plan.state.team.project.path_with_namespace
    return (
        f"After the merge, {plan.chart} is in {project}'s catalog (operators/{plan.chart}/), "
        f"with {sync.words()}. "
        + (
            _existing_note(plan)
            or "Nothing is deployed by the catalog itself: install it on a cluster from "
            "Wingman, or make it a fleet default."
        )
    )


def _existing_note(plan: AuthoringPlan) -> str | None:
    """The note on destinations that had the chart before and whose deploy config changes."""
    changed = [i for i in plan.impact if i.effect is Effect.CHANGED]
    if not changed:
        return None
    return (
        f"{len(changed)} destination(s) already deploy {plan.chart} "
        f"({', '.join(i.ref.name for i in changed)}), and this change moves what they deploy: "
        "listed below key by key, each to be confirmed. A manual-sync leaf deploys it when "
        "someone syncs it; an auto-sync one at once."
    )
