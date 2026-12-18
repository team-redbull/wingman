"""The bodies of New machine config (ADR-0077's 2026-12-18 amendment): a name and its Butane."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from wingman_day1.application.config_create import NewConfigCheck
from wingman_day1.domain.new_machine_config import MAX_BUTANE, ButaneCheck


class NewConfigIn(BaseModel):
    """``POST /api/day1/configs`` and its preview: the config's name and its Butane."""

    name: str = Field(min_length=1, max_length=253)
    """Saved as ``mc-files/<name>.bu``."""
    butane: str = Field(min_length=1, max_length=MAX_BUTANE + 1)


class ButaneCheckOut(BaseModel):
    """One rule of the Butane: kept, broken (``detail`` says why), or ``null`` when unchecked."""

    rule: Literal["yaml", "variant", "metadata-name", "version"]
    ok: bool | None
    detail: str | None

    @classmethod
    def of(cls, check: ButaneCheck) -> ButaneCheckOut:
        """From the check."""
        return cls(rule=check.rule.value, ok=check.ok, detail=check.detail)


class NewConfigCheckOut(BaseModel):
    """``POST /api/day1/configs/preview``: what the name and the Butane break; nothing written."""

    path: str | None
    """``mc-files/<name>.bu``; ``null`` while the name is no config name."""
    name_problems: list[str]
    taken: str | None
    """The file ``mc-files/`` already resolves the name to: saving is refused (``409``)."""
    checks: list[ButaneCheckOut]
    """Every rule of the Butane, in order: YAML, ``variant``, ``metadata.name``, ``version``."""

    @classmethod
    def of(cls, found: NewConfigCheck) -> NewConfigCheckOut:
        """From the check."""
        return cls(
            path=str(found.path) if found.path else None,
            name_problems=list(found.name_problems),
            taken=str(found.taken) if found.taken else None,
            checks=[ButaneCheckOut.of(c) for c in found.checks],
        )
