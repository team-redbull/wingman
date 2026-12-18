"""New machine config, from the Configs page (ADR-0077's 2026-12-18 amendment).

A name and its Butane, checked by ``domain.new_machine_config`` as they are
typed (a preview writes nothing), then saved as ``mc-files/<name>.bu`` by a
day1 merge request another admin approves. The save checks again: the
rules, a name ``mc-files/`` already has, and one an open merge request
already adds, read anew; GitLab refuses the commit of a file that exists by
then (ADR-0006). Wingman writes the file and never edits one.
"""

from __future__ import annotations

from dataclasses import dataclass

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import EntryKind, RepoPath
from wingman_core.domain.users import User
from wingman_day1.application.config_sources import ConfigSources
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.domain.changes import ConfigAddition, ProvisionResult
from wingman_day1.domain.errors import AlreadyInUseError, InvalidInputError
from wingman_day1.domain.new_machine_config import (
    OPENSHIFT_VERSION,
    ButaneCheck,
    butane_checks,
    name_problems,
    new_config_path,
    taken_by,
)
from wingman_day1.domain.paths import MC_FILES
from wingman_day1.ports.changes import ConfigAdditions
from wingman_day1.ports.repos import RepoReads


@dataclass(frozen=True, slots=True)
class NewConfigCheck:
    """What a new config's name and Butane break, before anything is written."""

    path: RepoPath | None
    """``mc-files/<name>.bu``; ``None`` while the name is no config name."""
    name_problems: tuple[str, ...]
    taken: RepoPath | None
    """The file ``mc-files/`` already resolves the name to."""
    checks: tuple[ButaneCheck, ...]

    @property
    def problems(self) -> list[str]:
        """Every broken rule, one line each, the name's first."""
        broken = [c.detail for c in self.checks if c.ok is False and c.detail]
        return [*self.name_problems, *broken]


class ConfigCreation:
    """Check and save a new machine config."""

    def __init__(
        self,
        machine_configs: MachineConfigService,
        day1: RepoReads,
        sources: ConfigSources,
        additions: ConfigAdditions,
    ) -> None:
        """Read ``mc-files/`` through the cached day1 repo; add through ``additions``."""
        self._machine_configs = machine_configs
        self._day1 = day1
        self._sources = sources
        self._additions = additions

    async def check(self, name: str, butane: str) -> NewConfigCheck:
        """What the name and the Butane break today; nothing is written."""
        catalog = await self._machine_configs.catalog()
        named = name_problems(name, catalog)
        path = None if named else new_config_path(name)
        taken = taken_by(name, await self._files()) if path is not None else None
        return NewConfigCheck(path, tuple(named), taken, tuple(butane_checks(butane)))

    async def create(self, name: str, butane: str, *, user: User) -> ProvisionResult:
        """Open the MR that adds ``mc-files/<name>.bu``, checked again first."""
        found = await self.check(name, butane)
        if found.problems or found.path is None:
            raise InvalidInputError(f"machine config {name!r} cannot be saved", found.problems)
        if found.taken is not None:
            raise AlreadyInUseError(f"{name}: mc-files/ already has it, as {found.taken}")
        pending = (await self._sources.open_changes(fresh=True)).adding.get(str(found.path))
        if pending is not None:
            raise AlreadyInUseError(
                f"{found.path}: merge request !{pending.merge_request.ref.iid} already adds it"
            )
        content = butane if butane.endswith("\n") else f"{butane}\n"
        return await self._additions.apply(
            ConfigAddition(
                path=found.path,
                content=content,
                requested_by=user,
                summary=(
                    f"Creating **{found.path}**, the machine config `{name}`. Its Butane's "
                    f"`version` is `{OPENSHIFT_VERSION}`, which the platform CI fills with each "
                    "cluster's OpenShift version (ADR-0077). No cluster names it yet."
                ),
            )
        )

    async def _files(self) -> list[RepoPath]:
        """Every file under ``mc-files/``; none without the folder."""
        try:
            entries = await self._day1.tree(MC_FILES, recursive=True)
        except NotFoundError:
            return []
        return [e.path for e in entries if e.kind is EntryKind.FILE]
