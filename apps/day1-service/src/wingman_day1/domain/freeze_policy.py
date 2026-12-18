"""A change freeze, the third kind of policy (ADR-0079): ``spec.freeze`` of a policy file.

```yaml
spec:
  freeze:
    reason: Incident in site1
    from: '2026-12-19T10:00:00Z'    # optional: absent, from when it merges
    until: '2026-12-21T18:00:00Z'   # required, after from
    scope: {sites: [site1], mces: []}   # empty or absent: the whole platform
```

The document is checked as strictly as a limit's or a replacement's: an
unknown key is refused, a time must carry its zone (UTC in the file), and
``until`` must come after ``from``. When it is active, and which writes it
refuses, is ``wingman_core.domain.freezes``'s to say.
"""

from __future__ import annotations

import datetime as dt
import re
from collections.abc import Sequence
from typing import Final

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from wingman_core.domain.freezes import Freeze

MAX_REASON: Final = 300
MAX_SCOPE: Final = 64
_NAME = re.compile(r"[a-z0-9]([-a-z0-9]*[a-z0-9])?")


def _names(values: tuple[str, ...], *, what: str) -> tuple[str, ...]:
    for value in values:
        if len(value) > 63 or not _NAME.fullmatch(value):
            raise ValueError(f"{what} {value!r} is not a folder name of the day1 repo")
    if len(set(values)) != len(values):
        raise ValueError(f"a {what} is named twice")
    return values


class FreezeScope(BaseModel):
    """``spec.freeze.scope``: sites and MCEs; both empty, the whole platform."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    sites: tuple[str, ...] = Field(default=(), max_length=MAX_SCOPE)
    mces: tuple[str, ...] = Field(default=(), max_length=MAX_SCOPE)

    @field_validator("sites")
    @classmethod
    def _sites(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        return _names(value, what="site")

    @field_validator("mces")
    @classmethod
    def _mces(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        return _names(value, what="MCE")


class FreezeSpec(BaseModel):
    """``spec.freeze``: why, from when (optional) and until when, and where."""

    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)

    reason: str = Field(min_length=1, max_length=MAX_REASON)
    starts: AwareDatetime | None = Field(default=None, alias="from")
    until: AwareDatetime
    scope: FreezeScope = Field(default_factory=FreezeScope)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("a freeze says why")
        return value.strip()

    @field_validator("starts", "until")
    @classmethod
    def _utc(cls, value: dt.datetime | None) -> dt.datetime | None:
        return value.astimezone(dt.UTC) if value is not None else None

    @model_validator(mode="after")
    def _order(self) -> FreezeSpec:
        if self.starts is not None and self.until <= self.starts:
            raise ValueError("until must come after from")
        return self

    def freeze(self, name: str) -> Freeze:
        """The freeze the core decides on."""
        return Freeze(
            name=name,
            reason=self.reason,
            until=self.until,
            starts=self.starts,
            sites=self.scope.sites,
            mces=self.scope.mces,
        )

    def summary(self) -> str:
        """The rule in a few words: ``frozen until 2026-12-21 18:00 UTC · site1``."""
        until = self.until.strftime("%Y-%m-%d %H:%M UTC")
        where = ", ".join((*self.scope.sites, *self.scope.mces)) or "the whole platform"
        return f"frozen until {until} · {where}"


def freeze_problems(
    freeze: FreezeSpec,
    sites: Sequence[str],
    mces: Sequence[str],
    now: dt.datetime,
    creating: bool,
) -> list[str]:
    """What the day1 repo and the clock say against a freeze: a scope it lacks, an end passed."""
    problems = [
        f"spec.freeze.scope.sites: no site {site!r} in the day1 repo"
        for site in freeze.scope.sites
        if site not in sites
    ]
    problems += [
        f"spec.freeze.scope.mces: no MCE {mce!r} in the day1 repo"
        for mce in freeze.scope.mces
        if mce not in mces
    ]
    if creating and freeze.until <= now:
        problems.append("spec.freeze.until: a new freeze ends in the future")
    return problems
