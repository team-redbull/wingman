"""The Configs page's use cases: each config file and what uses it, and its delete (ADR-0077).

Every machine config, network template and tuning profile the catalogues
offer, with what names it (``domain.config_usage``, read by
``config_sources``) and when its file last changed. Nothing is deleted by
itself: Delete opens a day1 merge request another admin approves, and is
refused when something names the file by then, read with fresh merge-request
lists (``CONFIG_IN_USE``), or when the file moved since it was read
(ADR-0006, ADR-0035). A replacement policy whose ``from`` nothing names is
done, and retires with its ``from`` files by one merge request.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Final

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import Commit, RepoPath
from wingman_core.domain.users import User
from wingman_day1.application.config_sources import (
    ClusterUse,
    ConfigSources,
    DefaultsUse,
    FlavorUse,
    MergeRequestUse,
    PolicyUse,
    Sources,
    Use,
)
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.domain.changes import ConfigRemoval, ProvisionResult
from wingman_day1.domain.config_usage import (
    ConfigFile,
    ConfigId,
    ConfigKind,
    ConfigState,
    Usage,
    config_files,
    replaced_ids,
    usage,
)
from wingman_day1.domain.errors import (
    AlreadyInUseError,
    ConfigInUseError,
    InvalidInputError,
    ResourceNotFoundError,
    StaleError,
)
from wingman_day1.domain.policies import Policy
from wingman_day1.ports.changes import ConfigRemovals
from wingman_day1.ports.repos import RepoReads

MAX_HISTORY_AT_ONCE: Final = 16
"""Files whose last change is looked up at once (each once per file and change, ADR-0041)."""

_KIND_WORDS: Final = {
    ConfigKind.MACHINE_CONFIG: "machine config",
    ConfigKind.NETWORK_TEMPLATE: "network template",
    ConfigKind.TUNING_PROFILE: "tuning profile",
    ConfigKind.TUNING_VARIANT: "tuning profile",
}


@dataclass(frozen=True, slots=True)
class ConfigRow:
    """One config file, what uses it, and when it last changed."""

    file: ConfigFile
    state: ConfigState
    users: tuple[Use, ...]
    replaced_by: tuple[str, ...]
    """The replacement policies whose ``from`` it is."""
    deleting: MergeRequestUse | None
    """An open merge request that deletes it."""
    last_change: Commit | None


@dataclass(frozen=True, slots=True)
class ConfigOverview:
    """Every config row, and the commit the day1 repo was read at (a delete's guard)."""

    rows: tuple[ConfigRow, ...]
    last_commit_id: str | None


@dataclass(frozen=True, slots=True)
class Retirement:
    """A replacement policy: whether its ``from`` is still used, and the files it retires."""

    policy: str
    users: tuple[Use, ...]
    files: tuple[RepoPath, ...]
    """The ``from`` files still in the repo; the policy's own file goes with them."""

    @property
    def done(self) -> bool:
        """Nothing names its ``from`` any more."""
        return not self.users


@dataclass(frozen=True, slots=True)
class _Read:
    files: list[ConfigFile]
    sources: Sources
    used: Usage[Use]


class ConfigService:
    """List the configs and what uses each; delete one nothing uses; retire a done replacement."""

    def __init__(
        self,
        sources: ConfigSources,
        machine_configs: MachineConfigService,
        policies: PolicyCatalog,
        day1: RepoReads,
        removals: ConfigRemovals,
    ) -> None:
        """Read through ``sources`` and the cached day1 repo; remove through ``removals``."""
        self._sources = sources
        self._machine_configs = machine_configs
        self._policies = policies
        self._day1 = day1
        self._removals = removals

    # ── Reads ───────────────────────────────────────────────────────────────

    async def overview(self) -> ConfigOverview:
        """Every config, by kind, with what uses it and its last change."""
        read = await self._read()
        limit = asyncio.Semaphore(MAX_HISTORY_AT_ONCE)

        async def changed(path: RepoPath) -> Commit | None:
            async with limit:
                return await self._day1.last_change(path)

        changes = await asyncio.gather(*(changed(f.path) for f in read.files))
        rows = tuple(
            ConfigRow(
                file,
                read.used.state(file.id),
                read.used.of(file.id),
                tuple(p.name for p in read.sources.replacements if file.id in _replaced(p)),
                read.sources.deleting.get(str(file.path)),
                change,
            )
            for file, change in zip(read.files, changes, strict=True)
        )
        return ConfigOverview(rows, await self._read_at(read.files))

    async def retirements(self) -> dict[str, Retirement]:
        """Each replacement policy that parses, by name: done or not, and what it retires."""
        read = await self._read()
        return {p.name: _retirement(p, read) for p in read.sources.replacements}

    # ── Changes ─────────────────────────────────────────────────────────────

    async def delete(
        self, path: str, *, user: User, last_commit_id: str | None = None
    ) -> ProvisionResult:
        """Open the MR that deletes one config file nothing uses, checked again now."""
        read = await self._read(fresh=True)
        file = next((f for f in read.files if str(f.path) == path), None)
        if file is None:
            raise ResourceNotFoundError(
                f"{path} is no config Wingman lists (a machine config, network template or "
                "tuning profile the catalogues offer)"
            )
        _require_not_deleting(read.sources, [file.path])
        users = read.used.of(file.id)
        if users:
            raise ConfigInUseError(f"{path} is in use now: it was not deleted", describe(users))
        guard = await self._guard(file.path, last_commit_id)
        what = _KIND_WORDS[file.id.kind]
        return await self._removals.apply(
            ConfigRemoval(
                name=str(file.path),
                paths=(file.path,),
                last_commit_ids=(guard,),
                requested_by=user,
                summary=(
                    f"Deleting **{file.path}**, the {what} `{file.id.name}`: no cluster file, "
                    "flavor, open merge request, policy or the nodepool defaults names it "
                    "(ADR-0077)."
                ),
            )
        )

    async def retire(
        self, name: str, *, user: User, last_commit_id: str | None = None
    ) -> ProvisionResult:
        """Open the MR that deletes a done replacement and its ``from`` files still in the repo."""
        entry = await self._policies.entry(name)
        policy = entry.policy
        if policy is None or policy.spec.replace is None:
            raise InvalidInputError(
                f"policy {name!r} replaces nothing to retire",
                ["only a replacement policy that parses retires; Remove deletes any other"],
            )
        read = await self._read(fresh=True)
        retirement = _retirement(policy, read)
        if not retirement.done:
            raise ConfigInUseError(
                f"policy {name!r} is not done: its {policy.spec.replace.source} is still used",
                describe(retirement.users),
            )
        _require_not_deleting(read.sources, retirement.files)
        removed = (*retirement.files, self._policies.path(name))
        guards = [await self._guard(p, last_commit_id) for p in removed]
        files = ", ".join(f"**{p}**" for p in retirement.files) or "no file (already gone)"
        return await self._removals.apply(
            ConfigRemoval(
                name=name,
                paths=removed,
                last_commit_ids=tuple(guards),
                requested_by=user,
                policy=name,
                summary=(
                    f"Retiring policy **{name}**: nothing names "
                    f"{policy.spec.replace.source} any more, so this deletes {files} and the "
                    "policy's own file (ADR-0077)."
                ),
            )
        )

    # ── Internals ───────────────────────────────────────────────────────────

    async def _read(self, *, fresh: bool = False) -> _Read:
        catalog, tuning, sources = await asyncio.gather(
            self._machine_configs.catalog(),
            self._machine_configs.tuning(),
            self._sources.read(fresh=fresh),
        )
        hardware = {
            hw
            for p in sources.replacements
            for hw in (c.name for c in _replaced(p) if c.kind is ConfigKind.NETWORK_TEMPLATE)
        }
        used = usage(sources.sources, catalog, clusters=sources.clusters, hardware=hardware)
        return _Read(config_files(catalog, tuning), sources, used)

    async def _read_at(self, files: Sequence[ConfigFile]) -> str | None:
        """The commit the day1 repo is read at: every file of one read shares it (ADR-0035)."""
        if not files:
            return None
        try:
            return (await self._day1.read(files[0].path)).last_commit_id
        except NotFoundError:
            return None

    async def _guard(self, path: RepoPath, expected: str | None) -> str:
        """The commit to guard the delete with; ``StaleError`` when the file moved since."""
        try:
            file = await self._day1.read(path)
        except NotFoundError as exc:
            raise ResourceNotFoundError(f"{path} is no longer in the day1 repo") from exc
        if (
            expected is not None
            and expected != file.last_commit_id
            and await self._day1.changed_since(path, expected)
        ):
            raise StaleError(
                f"{path} changed since it was read ({expected[:8]} → "
                f"{file.last_commit_id[:8]}); reload and try again"
            )
        return expected or file.last_commit_id


def _replaced(policy: Policy) -> list[ConfigId]:
    replace = policy.spec.replace
    return replaced_ids(replace) if replace is not None else []


def _retirement(policy: Policy, read: _Read) -> Retirement:
    ids = _replaced(policy)
    users = tuple(dict.fromkeys(u for config in ids for u in read.used.of(config)))
    files = tuple(f.path for f in read.files if f.id in ids)
    return Retirement(policy.name, users, files)


def _require_not_deleting(sources: Sources, files: Iterable[RepoPath]) -> None:
    """Refuse a second merge request for a file an open one already deletes."""
    for path in files:
        pending = sources.deleting.get(str(path))
        if pending is not None:
            raise AlreadyInUseError(
                f"{path}: merge request !{pending.merge_request.ref.iid} already deletes it"
            )


def describe(users: Iterable[Use]) -> list[str]:
    """What uses a config, one line each, for a refusal's ``details.problems``."""
    return [_line(use) for use in users]


def _line(use: Use) -> str:
    match use:
        case ClusterUse(ref=ref, nodepool=nodepool):
            where = f", NodePool {nodepool}" if nodepool else ""
            return f"cluster {ref.name} ({ref.site}/{ref.mce}{where})"
        case FlavorUse(name=name, version=version):
            return f"flavor {name}" + (f" {version}" if version else "")
        case MergeRequestUse(repo=repo, merge_request=mr):
            return f"open merge request !{mr.ref.iid} in the {repo} repo: {mr.title}"
        case PolicyUse(name=name):
            return f"policy {name} (it replaces another config with this one)"
        case DefaultsUse():
            return "the nodepool defaults (every new nodepool starts with it)"
