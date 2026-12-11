"""The bodies of ``/api/day2`` add-on authoring (ADR-0043, ADR-0053).

What each write answers, its plan or its MR, is in ``authoring_plan_schemas``.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from wingman_day2.api.v1.ocp_pins_schemas import OcpVersionsIn
from wingman_day2.api.v1.schemas import (
    ConfirmedIn,
    FileChangeOut,
    FindingOut,
    MRDetailOut,
    OcpPinIn,
    SyncOut,
    _Input,
    findings,
)
from wingman_day2.application.authoring.create import NewAddon
from wingman_day2.application.authoring.plan import SCOPE_LABELS
from wingman_day2.application.authoring.reads import AddonTemplate, FleetDefault
from wingman_day2.application.changes.mces import MceInstall, MceInstalls
from wingman_day2.application.team_default import TeamDefaultEdit
from wingman_day2.domain.clusters import DefaultsScope
from wingman_day2.domain.deploy_config import (
    IGNORE_DIFFERENCES,
    PATH,
    PROJECT_NAMESPACE,
    REPOURL,
    TARGET_REVISION,
)
from wingman_day2.domain.ocp_pins import PinEdits
from wingman_day2.domain.sync_policy import KNOWN_SYNC_OPTIONS, SyncSettings

# ── Requests ────────────────────────────────────────────────────────────────


class SyncIn(_Input):
    """A leaf app's sync options (ADR-0043)."""

    auto_sync: bool = False
    prune: bool = Field(default=False, description="Only with auto_sync.")
    self_heal: bool = Field(default=False, description="Only with auto_sync.")
    sync_options: list[str] = Field(default_factory=list, description="Name=value, in order.")

    def settings(self) -> SyncSettings:
        """The domain settings (checked where they are used)."""
        return SyncSettings(self.auto_sync, self.prune, self.self_heal, tuple(self.sync_options))


class CreateAddonBody(_Input):
    """A new add-on in a team's catalog (``operators/<name>/``), optionally a fleet default."""

    name: str
    repourl: str
    target_revision: str | None = Field(default=None, description="A chart repo branch; HEAD.")
    path: str | None = None
    project_namespace: str | None = None
    sync: SyncIn
    ignore_differences: list[dict[str, Any]] | None = None
    values: dict[str, Any] = Field(default_factory=dict)
    default_scope: DefaultsScope | None = None
    default_values: dict[str, Any] = Field(default_factory=dict)
    ocp_versions: list[OcpPinIn] = Field(default_factory=list, description="Its pins, if any.")
    confirm_changes: list[str] = Field(default_factory=list)
    expected_digest: str | None = Field(default=None, description="The preview's digest.")
    message: str | None = None

    def spec(self, team: str) -> NewAddon:
        """The application's request."""
        return NewAddon(
            team=team,
            chart=self.name,
            repourl=self.repourl,
            sync=self.sync.settings(),
            target_revision=self.target_revision,
            path=self.path,
            project_namespace=self.project_namespace,
            ignore_differences=list(self.ignore_differences) if self.ignore_differences else None,
            values=self.values,
            default_scope=self.default_scope,
            default_values=self.default_values,
            pins=tuple(p.spec() for p in self.ocp_versions),
            confirm_changes=tuple(self.confirm_changes),
        )


_DEPLOY_KEYS = {
    "repourl": REPOURL,
    "target_revision": TARGET_REVISION,
    "path": PATH,
    "project_namespace": PROJECT_NAMESPACE,
    "ignore_differences": IGNORE_DIFFERENCES,
}


class UpdateTeamDefaultBody(_Input):
    """An edit of ``operators/<addon>/``: absent fields are unchanged, ``null`` removes a key."""

    repourl: str | None = None
    target_revision: str | None = None
    path: str | None = None
    project_namespace: str | None = None
    sync: SyncIn | None = Field(default=None, description="Absent or null: unchanged.")
    ignore_differences: list[dict[str, Any]] | None = None
    values: dict[str, Any] | None = Field(default=None, description="Absent or null: unchanged.")
    ocp_versions: OcpVersionsIn | None = Field(
        default=None, description="Its pins added, changed, removed in the same MR. Absent: none."
    )
    last_commit_id: str | None = None
    confirm_changes: list[str] = Field(default_factory=list)
    expected_digest: str | None = Field(default=None, description="The preview's digest.")
    message: str | None = None

    def edit(self) -> TeamDefaultEdit:
        """The application's request: only the fields the body sent."""
        sent = self.model_fields_set
        return TeamDefaultEdit(
            keys={
                key: getattr(self, field) for field, key in _DEPLOY_KEYS.items() if field in sent
            },
            sync=self.sync.settings() if self.sync is not None else None,
            values=self.values,
            pins=self.ocp_versions.edits() if self.ocp_versions else PinEdits(),
            last_commit_id=self.last_commit_id,
        )


class MakeDefaultBody(_Input):
    """Make an add-on a fleet default."""

    values: dict[str, Any] = Field(default_factory=dict)
    sync: SyncIn | None = Field(default=None, description="null: the team default's.")
    confirm_changes: list[str] = Field(default_factory=list)
    expected_digest: str | None = Field(default=None, description="The preview's digest.")
    message: str | None = None


class UpdateFleetDefaultBody(_Input):
    """An edit of ``defaults/<scope>/<addon>/``: absent fields are unchanged."""

    values: dict[str, Any] | None = None
    sync: SyncIn | None = Field(default=None, description="null: back to the team default's.")
    last_commit_id: str | None = None
    confirm_changes: list[str] = Field(default_factory=list)
    expected_digest: str | None = Field(default=None, description="The preview's digest.")
    message: str | None = None


class DestinationValuesBody(ConfirmedIn):
    """A destination's ``values-<name>.yaml`` of a fleet default; null or {} deletes it."""

    values: dict[str, Any] | None


class MceInstallsBody(_Input):
    """Deploy an add-on on specific MCEs: one MR per MCE, in each one's own folder."""

    clusters: list[str] = Field(min_length=1, description="MCE ids, mce:<site>:<env>:<mce>.")
    values: dict[str, Any] = Field(default_factory=dict, description="Each MCE's values.yaml.")
    message: str | None = None


# ── Responses ───────────────────────────────────────────────────────────────


class ScopeOut(BaseModel):
    """A fleet scope and the destinations a default there reaches today."""

    scope: str
    label: str
    destinations: list[str]


class AddonTemplateOut(BaseModel):
    """What a new add-on form starts from."""

    team: str
    writable: bool
    read_only_reason: str | None
    sync: SyncOut
    sync_source: str
    repourl_prefix: str = Field(
        description="`<GITLAB_URL>/<team>/helm-charts/`: where a new add-on's chart repo is "
        "suggested, as `<prefix><name>.git` (ADR-0060). Only a suggestion: any repourl is accepted."
    )
    known_sync_options: list[str]
    scopes: list[ScopeOut]

    @classmethod
    def of(cls, template: AddonTemplate) -> AddonTemplateOut:
        """From the application value."""
        return cls(
            team=template.team,
            writable=template.access.writable,
            read_only_reason=template.access.reason,
            sync=SyncOut.of(template.sync),
            sync_source=template.sync_source,
            repourl_prefix=template.repourl_prefix,
            known_sync_options=list(KNOWN_SYNC_OPTIONS),
            scopes=[
                ScopeOut(
                    scope=str(s.scope),
                    label=s.label,
                    destinations=[ref.id for ref in s.destinations],
                )
                for s in template.scopes
            ],
        )


class FleetDefaultOut(BaseModel):
    """One ``defaults/<scope>/<chart>/`` of a team."""

    team: str
    chart: str
    scope: str
    scope_label: str
    path: str
    in_catalog: bool
    values: dict[str, Any]
    values_exists: bool
    sync: SyncOut
    sync_overridden: bool
    reach: list[str]
    excluded: list[str]
    tweaks: list[str]
    last_commit_id: str | None
    writable: bool
    read_only_reason: str | None
    warnings: list[FindingOut]

    @classmethod
    def of(cls, default: FleetDefault) -> FleetDefaultOut:
        """From the application value."""
        return cls(
            team=default.team,
            chart=default.chart,
            scope=str(default.scope),
            scope_label=SCOPE_LABELS[default.scope],
            path=str(default.folder),
            in_catalog=default.in_catalog,
            values=default.values.values,
            values_exists=default.values.exists,
            sync=SyncOut.of(default.sync),
            sync_overridden=default.sync_overridden,
            reach=[ref.id for ref in default.reach],
            excluded=[ref.id for ref in default.excluded],
            tweaks=[str(p) for p in default.tweaks],
            last_commit_id=default.last_commit_id,
            writable=default.access.writable,
            read_only_reason=default.access.reason,
            warnings=findings(default.findings),
        )


class MceInstallOut(BaseModel):
    """One chosen MCE of a deploy on specific MCEs."""

    cluster: str
    name: str
    status: str = Field(description="planned (a dry run), opened, refused or failed.")
    files: list[FileChangeOut]
    notes: list[str]
    warnings: list[FindingOut]
    merge_request: MRDetailOut | None
    detail: str | None = Field(description="Why it was refused or failed.")
    rule: str | None

    @classmethod
    def of(cls, team: str, install: MceInstall) -> MceInstallOut:
        """From the application value."""
        error = install.refused or install.failed
        rule = install.refused.details.get("rule") if install.refused is not None else None
        result = install.result
        return cls(
            cluster=install.cluster.id,
            name=install.cluster.name,
            status=install.status,
            files=[FileChangeOut.of(c) for c in install.changes],
            notes=list(result.notes if result else install.notes),
            warnings=findings(install.findings),
            merge_request=MRDetailOut.of(team, result.merge_request) if result else None,
            detail=(getattr(error, "detail", None) or str(error)) if error is not None else None,
            rule=str(rule) if rule is not None else None,
        )


class MceInstallsOut(BaseModel):
    """A deploy on specific MCEs: each chosen MCE, in the order asked."""

    team: str
    chart: str
    installs: list[MceInstallOut]

    @classmethod
    def of(cls, result: MceInstalls) -> MceInstallsOut:
        """From the application value."""
        return cls(
            team=result.team,
            chart=result.chart,
            installs=[MceInstallOut.of(result.team, i) for i in result.installs],
        )
