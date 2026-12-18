"""The bodies of ``/api/day1/policies`` (ADR-0076): a policy and what it finds today.

A policy is sent and returned in its file's shape (``apiVersion``, ``kind``,
``metadata``, ``spec``, with ``from``, ``max``, ``fromHardware``), so the
web's form and the file in GitLab read the same.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_serializer

from wingman_day1.api.v1.configs_schemas import RetirementOut
from wingman_day1.api.v1.freezes_schemas import FreezeOut
from wingman_day1.application.policy_status import Counted, OnFrom, PolicyStatus
from wingman_day1.domain.policies import Policy


class CountedOut(BaseModel):
    """A cluster or an MCE over a limit."""

    name: str
    site: str
    mce: str
    count: int

    @classmethod
    def of(cls, counted: Counted) -> CountedOut:
        """From the status."""
        return cls(name=counted.name, site=counted.site, mce=counted.mce, count=counted.count)


class OnFromOut(BaseModel):
    """A cluster still on a replacement's ``from``, and the NodePools that list it."""

    cluster: str
    site: str
    mce: str
    nodepools: list[str]
    flavor: str | None
    """The flavor it follows: the swap comes through the flavor's next version."""

    @classmethod
    def of(cls, found: OnFrom) -> OnFromOut:
        """From the status."""
        ref = found.ref
        return cls(
            cluster=ref.name,
            site=ref.site,
            mce=ref.mce,
            nodepools=list(found.nodepools),
            flavor=found.flavor,
        )


class PolicyOut(BaseModel):
    """``GET /api/day1/policies``: one policy file, and what it finds today."""

    name: str
    kind: Literal["limit", "replace", "freeze"] | None
    """``None`` for a file that does not parse."""
    summary: str
    """The rule in a few words: ``cluster-nodes ≤ 40``, ``a → b by 2027-03-31``."""
    policy: Policy | None
    """The document, in its file's shape; ``None`` with ``load_error``."""
    last_commit_id: str | None
    """Send it back with an edit or a removal."""
    load_error: str | None = None
    load_problems: list[str] = Field(default_factory=list)
    problems: list[str] = Field(default_factory=list)
    """What ``mc-files/`` says against it (a ``to`` gone): it loads, but a save is refused."""
    measured: int = 0
    """How many clusters or MCEs a limit measured."""
    over: list[CountedOut] = Field(default_factory=list)
    """A limit's clusters or MCEs over it, the most first: kept, and they cannot grow."""
    unmeasured: str | None = None
    """Why a limit was not measured (server-scan not answering)."""
    on_from: list[OnFromOut] = Field(default_factory=list)
    """A replacement's clusters whose NodePools still list ``from``."""
    flavors: list[str] = Field(default_factory=list)
    """Flavors that still list ``from``: their next version swaps it."""
    defaults: bool = False
    """``nodepool-defaults.yaml`` still lists ``from``; a new nodepool gets ``to`` instead."""
    overdue: bool = False
    """A replacement past its deadline."""
    retirement: RetirementOut | None = None
    """A replacement's: done once nothing uses its ``from``, and what Retire deletes (ADR-0077)."""
    freeze: FreezeOut | None = None
    """A freeze's: active, upcoming or ended, and who opened it (ADR-0079)."""

    @field_serializer("policy")
    def _as_file(self, policy: Policy | None) -> dict[str, object] | None:
        """The document as its file names it, without the kind it is not."""
        return policy.model_dump(mode="json", by_alias=True, exclude_none=True) if policy else None

    @classmethod
    def of(
        cls,
        status: PolicyStatus,
        *,
        retirement: RetirementOut | None = None,
        freeze: FreezeOut | None = None,
    ) -> PolicyOut:
        """From the status, a replacement's retirement and a freeze's state."""
        entry, policy = status.entry, status.entry.policy
        error = entry.error
        return cls(
            name=entry.name,
            kind=policy.policy_kind.value if policy else None,
            summary=policy.summary() if policy else "",
            policy=policy,
            last_commit_id=entry.last_commit_id,
            load_error=str(error) if error else None,
            load_problems=list(error.problems) if error else [],
            problems=list(status.problems),
            measured=status.measured,
            over=[CountedOut.of(c) for c in status.over],
            unmeasured=status.unmeasured,
            on_from=[OnFromOut.of(f) for f in status.on_from],
            flavors=list(status.flavors),
            defaults=status.defaults,
            overdue=status.overdue,
            retirement=retirement,
            freeze=freeze,
        )


class PolicyPreviewOut(PolicyOut):
    """``POST /api/day1/policies/preview``: what a policy would find if it were saved."""

    exists: bool
    """A policy of this name is already in the day1 repo: saving it as new is refused."""

    @classmethod
    def preview(cls, status: PolicyStatus, *, exists: bool) -> PolicyPreviewOut:
        """From the preview's status."""
        return cls(**dict(PolicyOut.of(status)), exists=exists)
