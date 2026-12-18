"""The platform's policies, read from ``policies/`` in the day1 repo (ADR-0076).

Read like ``mc-files/`` (ADR-0027): through the cached default-branch reads
(ADR-0011, ADR-0035), so a merged policy counts within the cache TTL, or at
once with the GitLab webhook. A repo without ``policies/`` has none. A file
that does not parse is listed with its error, never dropped (ADR-0004), and
counts for nothing: a broken limit blocks no change.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

from wingman_core.domain.errors import NotFoundError
from wingman_core.domain.git import EntryKind, RepoPath
from wingman_day1.domain import paths
from wingman_day1.domain.errors import InvalidPolicyError, ResourceNotFoundError
from wingman_day1.domain.policies import Policy, parse_policy
from wingman_day1.ports.repos import RepoReads


@dataclass(frozen=True, slots=True)
class PolicyEntry:
    """One file under ``policies/``: a policy, or why it could not be read."""

    name: str
    policy: Policy | None
    error: InvalidPolicyError | None = None
    last_commit_id: str | None = None
    """The commit the repo was read at: an edit or delete sends it back (ADR-0035)."""


class PolicyCatalog:
    """Read ``policies/``."""

    def __init__(self, day1: RepoReads) -> None:
        """Read through ``day1`` (cached)."""
        self._day1 = day1

    async def entries(self) -> list[PolicyEntry]:
        """Every ``<name>.yaml`` under ``policies/``, by name; none without the folder."""
        try:
            found = await self._day1.tree(paths.POLICIES)
        except NotFoundError:
            return []
        names = sorted(
            e.name.removesuffix(paths.POLICY_SUFFIX)
            for e in found
            if e.kind is EntryKind.FILE and e.name.endswith(paths.POLICY_SUFFIX)
        )
        return list(await asyncio.gather(*(self.entry(name) for name in names)))

    async def entry(self, name: str) -> PolicyEntry:
        """One policy file, parsed or with its error; missing → ``ResourceNotFoundError``."""
        try:
            file = await self._day1.read(self.path(name))
        except NotFoundError as exc:
            raise ResourceNotFoundError(f"policy {name!r} does not exist") from exc
        try:
            policy = parse_policy(file.content, expected_name=name)
        except InvalidPolicyError as exc:
            return PolicyEntry(name, None, exc, file.last_commit_id)
        return PolicyEntry(name, policy, None, file.last_commit_id)

    async def policies(self) -> list[Policy]:
        """The policies that parse, by name."""
        return [e.policy for e in await self.entries() if e.policy is not None]

    def path(self, name: str) -> RepoPath:
        """``policies/<name>.yaml``; a name that cannot be a file is no policy."""
        try:
            return paths.policy_file(name)
        except ValueError as exc:
            raise ResourceNotFoundError(f"policy {name!r} does not exist") from exc
