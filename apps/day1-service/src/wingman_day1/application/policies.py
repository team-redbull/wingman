"""The Policies page's use cases: each policy and what it finds, a preview, and its MRs (ADR-0076).

A policy is created, changed and removed in Wingman, each as a merge request
in the day1 repo that another admin approves through Approvals, as a
flavor's is. A save is refused when the document breaks a rule
(``domain/policies``) or ``mc-files/`` lacks what it names; an edit or
delete is guarded by the commit it was read at (ADR-0006, ADR-0035).
"""

from __future__ import annotations

import asyncio
import datetime as dt
from typing import Final

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.freezes import FreezeState
from wingman_core.domain.users import User
from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.application.clusters import ClusterService
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.policy_catalog import PolicyCatalog, PolicyEntry
from wingman_day1.application.policy_status import Fleet, PolicyStatus, server_counts, status_of
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain.changes import PolicyAction, PolicyChange, ProvisionResult
from wingman_day1.domain.errors import (
    AlreadyInUseError,
    InvalidInputError,
    InvalidPolicyError,
    ResourceNotFoundError,
    ServerScanError,
    StaleError,
)
from wingman_day1.domain.freeze_policy import freeze_problems
from wingman_day1.domain.policies import Measure, Policy, catalog_problems, dump_policy
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.changes import PolicyChanges
from wingman_day1.ports.repos import RepoReads

NO_SERVER_SCAN: Final = "server-scan is not set up here (SERVER_SCAN_URL): MCEs are not measured"


class PolicyService:
    """List, preview, create, change and remove platform policies."""

    def __init__(
        self,
        catalog: PolicyCatalog,
        changes: PolicyChanges,
        day1: RepoReads,
        *,
        clusters: ClusterService,
        sites: SiteCatalog,
        specs: SpecCatalog,
        machine_configs: MachineConfigService,
        inventory: ServerInventory | None,
        clock: Clock = system_clock,
    ) -> None:
        """Read policies through ``catalog``, write through ``changes``; measure the rest.

        ``inventory`` is server-scan (``None`` where it is not set up): the
        ``mce-servers`` measure reads it, nothing else does.
        """
        self._catalog = catalog
        self._changes = changes
        self._day1 = day1
        self._clusters = clusters
        self._sites = sites
        self._specs = specs
        self._machine_configs = machine_configs
        self._inventory = inventory
        self._clock = clock

    # ── Reads ───────────────────────────────────────────────────────────────

    async def overview(self) -> list[PolicyStatus]:
        """Every policy, by name, with what it finds today."""
        entries = await self._catalog.entries()
        fleet = await self._fleet([e.policy for e in entries if e.policy is not None])
        return [status_of(entry, fleet) for entry in entries]

    async def get(self, name: str) -> PolicyStatus:
        """One policy and what it finds; missing → ``ResourceNotFoundError``."""
        entry = await self._catalog.entry(name)
        fleet = await self._fleet([entry.policy] if entry.policy else [])
        return status_of(entry, fleet)

    async def preview(self, policy: Policy) -> tuple[PolicyStatus, bool]:
        """What ``policy`` would find if it were saved, and whether a policy of its name exists."""
        exists = await self._exists(policy.name)
        fleet = await self._fleet([policy])
        return status_of(PolicyEntry(policy.name, policy), fleet), exists

    async def replacements(self) -> list[Policy]:
        """The replacement policies that parse, by name: what new nodepools never get."""
        return [p for p in await self._catalog.policies() if p.spec.replace is not None]

    # ── Changes ─────────────────────────────────────────────────────────────

    async def create(self, policy: Policy, *, user: User) -> ProvisionResult:
        """Open the MR that adds ``policies/<name>.yaml``; a new freeze must end in the future."""
        await self._require_savable(policy, creating=True)
        if await self._exists(policy.name):
            raise AlreadyInUseError(f"policy {policy.name!r} already exists")
        return await self._changes.apply(
            PolicyChange(
                PolicyAction.CREATE,
                policy.name,
                user,
                _summary("Creating", policy),
                content=dump_policy(policy),
            )
        )

    async def update(
        self, name: str, policy: Policy, *, user: User, last_commit_id: str | None = None
    ) -> ProvisionResult:
        """Open the MR that replaces the policy; its name cannot change."""
        if policy.name != name:
            raise InvalidInputError(
                "a policy cannot be renamed",
                [f"metadata.name is {policy.name!r}, the policy being changed is {name!r}"],
            )
        await self._require_savable(policy)
        current = await self._current(name, last_commit_id)
        return await self._changes.apply(
            PolicyChange(
                PolicyAction.UPDATE,
                name,
                user,
                _summary("Changing", policy),
                content=dump_policy(policy),
                last_commit_id=current,
            )
        )

    async def delete(
        self, name: str, *, user: User, last_commit_id: str | None = None
    ) -> ProvisionResult:
        """Open the MR that removes the policy; a broken file can be removed too."""
        current = await self._current(name, last_commit_id)
        return await self._changes.apply(
            PolicyChange(
                PolicyAction.DELETE,
                name,
                user,
                f"Removing policy **{name}**: what it limited or replaced is no longer checked.",
                last_commit_id=current,
            )
        )

    # ── Internals ───────────────────────────────────────────────────────────

    async def _fleet(self, policies: list[Policy]) -> Fleet:
        """One read of what ``policies`` measure; server-scan only for an ``mce-servers`` limit."""
        servers = any(
            p.spec.limit is not None and p.spec.limit.measure is Measure.MCE_SERVERS
            for p in policies
        )
        clusters, catalog, specs, defaults, counted = await asyncio.gather(
            self._clusters.clusters(),
            self._machine_configs.catalog(),
            self._specs.entries(),
            self._machine_configs.defaults(),
            self._servers() if servers else _none(),
        )
        counts, unread = counted
        return Fleet(
            clusters,
            catalog,
            specs,
            [entry.to_input() for entry in defaults.defaults.configs],
            counts,
            unread,
            today=self._clock().date(),
        )

    async def _servers(self) -> tuple[dict[tuple[str, str], int] | None, str | None]:
        """Each MCE's servers in server-scan, or why they are unknown."""
        if self._inventory is None:
            return None, NO_SERVER_SCAN
        try:
            rows, tree = await asyncio.gather(self._inventory.rows(), self._sites.tree())
        except ServerScanError as exc:
            return None, f"server-scan did not answer: {exc}"
        return server_counts(rows, tree.mces), None

    async def lift(
        self, name: str, *, user: User, last_commit_id: str | None = None
    ) -> ProvisionResult:
        """Lift a freeze early (ADR-0079): its ``until`` becomes now; one not started is removed."""
        entry = await self._catalog.entry(name)
        policy = entry.policy
        freeze = policy.spec.freeze if policy is not None else None
        if policy is None or freeze is None:
            raise InvalidInputError(f"policy {name!r} is no freeze", ["only a freeze is lifted"])
        now = self._clock()
        state = freeze.freeze(name).state(now)
        if state is FreezeState.ENDED:
            raise InvalidInputError(f"freeze {name!r} has ended", ["nothing to lift"])
        if state is FreezeState.UPCOMING:
            return await self.delete(name, user=user, last_commit_id=last_commit_id)
        lifted = now.replace(second=0, microsecond=0) + dt.timedelta(minutes=1)
        spec = policy.spec.model_copy(
            update={"freeze": freeze.model_copy(update={"until": lifted})}
        )
        current = await self._current(name, last_commit_id)
        return await self._changes.apply(
            PolicyChange(
                PolicyAction.UPDATE,
                name,
                user,
                f"Lifting freeze **{name}**: changes are allowed again once this merges.",
                content=dump_policy(policy.model_copy(update={"spec": spec})),
                last_commit_id=current,
            )
        )

    async def _require_savable(self, policy: Policy, *, creating: bool = False) -> None:
        """``mc-files/`` offers what a replacement names (ADR-0027); a freeze's scope exists."""
        problems = catalog_problems(policy, await self._machine_configs.catalog())
        if policy.spec.freeze is not None:
            tree = await self._sites.tree()
            problems += freeze_problems(
                policy.spec.freeze, tree.sites, [m for _, m in tree.mces], self._clock(), creating
            )
        if problems:
            raise InvalidPolicyError(f"policy {policy.name!r} cannot be saved", problems)

    async def _exists(self, name: str) -> bool:
        try:
            await self._day1.read(self._catalog.path(name))
        except (NotFoundError, ResourceNotFoundError):
            return False
        return True

    async def _current(self, name: str, expected: str | None) -> str:
        """The commit to guard the write with; ``StaleError`` when the file moved since."""
        path = self._catalog.path(name)
        try:
            file = await self._day1.read(path)
        except NotFoundError as exc:
            raise ResourceNotFoundError(f"policy {name!r} does not exist") from exc
        if (
            expected is not None
            and expected != file.last_commit_id
            and await self._day1.changed_since(path, expected)
        ):
            raise StaleError(
                f"policy {name!r} changed since it was read ({expected[:8]} → "
                f"{file.last_commit_id[:8]}); reload and try again"
            )
        return expected or file.last_commit_id


async def _none() -> tuple[None, None]:
    return None, None


def _summary(verb: str, policy: Policy) -> str:
    description = f"\n\n{policy.metadata.description}" if policy.metadata.description else ""
    return f"{verb} policy **{policy.name}**: {policy.summary()}.{description}"
