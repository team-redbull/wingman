"""What every add-on authoring write answers (ADR-0043, ADR-0053): its plan or its MR.

A dry run answers the plan (``AuthoringPlanOut``); a real run the MR it opened
(``AuthoringChangeOut``). Both say what the MR writes, which destinations it
reaches and what changes for each. The authoring and OCP-version pin routers
answer with them.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from wingman_day2.api.v1.schemas import FileChangeOut, FindingOut, MRDetailOut, findings
from wingman_day2.application.authoring.plan import (
    Adoption,
    AuthoringPlan,
    AuthoringResult,
    DestinationImpact,
    KeyChange,
)


class PlannedFileOut(BaseModel):
    """One file a plan writes: its new text and its text before."""

    action: str
    path: str
    content: str | None
    previous: str | None


class KeyChangeOut(BaseModel):
    """One leaf of a destination's effective deploy config or values that changes.

    ``after_null``: a Helm ``null``, which deletes the key and the chart's own default.
    """

    stack: str
    key: str
    before: Any
    after: Any
    after_null: bool = False

    @classmethod
    def of(cls, change: KeyChange) -> KeyChangeOut:
        """From the application value."""
        return cls(
            stack=change.stack,
            key=change.key,
            before=change.before,
            after=change.after,
            after_null=change.after_null,
        )


class ImpactOut(BaseModel):
    """What an authoring MR does to one destination's app of the chart (ADR-0053)."""

    cluster: str
    name: str
    kind: str
    effect: str
    app_name: str
    changes: list[KeyChangeOut]
    orphaned: bool

    @classmethod
    def of(cls, impact: DestinationImpact) -> ImpactOut:
        """From the application value."""
        return cls(
            cluster=impact.ref.id,
            name=impact.ref.name,
            kind=str(impact.ref.kind),
            effect=str(impact.effect),
            app_name=impact.app_name,
            changes=[KeyChangeOut.of(c) for c in impact.changes],
            orphaned=impact.orphaned,
        )


class MovedOut(BaseModel):
    """A file moved into the fleet default."""

    model_config = ConfigDict(populate_by_name=True)

    from_: str = Field(serialization_alias="from")
    to: str


class AdoptionOut(BaseModel):
    """A cluster whose own chart folder moves into the new fleet default."""

    cluster: str
    name: str
    moved: list[MovedOut]
    deleted: list[str]
    gitkeep: str | None
    changes: list[KeyChangeOut]
    exclusion_removed: bool

    @classmethod
    def of(cls, adoption: Adoption) -> AdoptionOut:
        """From the application value."""
        return cls(
            cluster=adoption.ref.id,
            name=adoption.ref.name,
            moved=[MovedOut(from_=str(a), to=str(b)) for a, b in adoption.moved],
            deleted=[str(p) for p in adoption.deleted],
            gitkeep=str(adoption.gitkeep) if adoption.gitkeep else None,
            changes=[KeyChangeOut.of(c) for c in adoption.changes],
            exclusion_removed=adoption.exclusion_removed,
        )


class _AuthoringFields(BaseModel):
    action: str
    chart: str
    scope: str | None
    reach: list[str]
    adopted: list[AdoptionOut]
    impact: list[ImpactOut]
    excluded: list[str]
    needs_confirmation: list[str]
    digest: str
    warnings: list[FindingOut]
    notes: list[str]

    @staticmethod
    def fields_of(plan: AuthoringPlan) -> dict[str, Any]:
        return {
            "action": str(plan.action),
            "chart": plan.chart,
            "scope": str(plan.scope) if plan.scope else None,
            "reach": [ref.id for ref in plan.reach],
            "adopted": [AdoptionOut.of(a) for a in plan.adopted],
            "impact": [ImpactOut.of(i) for i in plan.impact],
            "excluded": [ref.id for ref in plan.excluded],
            "needs_confirmation": plan.needs_confirmation,
            "digest": plan.digest,
            "warnings": findings(plan.findings),
            "notes": list(plan.notes),
        }


class AuthoringPlanOut(_AuthoringFields):
    """A dry run: what the MR would write and do; nothing was opened."""

    team: str
    title: str
    files: list[PlannedFileOut]

    @classmethod
    def of(cls, plan: AuthoringPlan) -> AuthoringPlanOut:
        """From the plan."""
        return cls(
            team=plan.team,
            title=plan.title,
            files=[
                PlannedFileOut(
                    action=str(c.kind),
                    path=str(c.path),
                    content=c.content,
                    previous=plan.previous.get(str(c.path)),
                )
                for c in plan.changes
            ],
            **cls.fields_of(plan),
        )


class AuthoringChangeOut(MRDetailOut, _AuthoringFields):
    """An opened authoring MR (an ``MRDetail``) plus what it writes and does."""

    files: list[FileChangeOut]

    @classmethod
    def of_result(cls, result: AuthoringResult) -> AuthoringChangeOut:
        """From the result of a real (not dry) run."""
        plan, merge_request = result.plan, result.merge_request
        if merge_request is None:
            raise ValueError("a dry run opened no merge request")
        base = MRDetailOut.of(plan.team, merge_request)
        return cls(
            **base.model_dump(),
            files=[FileChangeOut.of(c) for c in plan.changes],
            **_AuthoringFields.fields_of(plan),
        )
