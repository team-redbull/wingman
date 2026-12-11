"""Preview and propose linking existing clusters to a flavor: one merge request each.

The import checks every pick again before it opens anything, then opens each
cluster's merge request on its own, a few at a time, and asks day2 for each
opened cluster's missing add-ons (ADR-0037, ADR-0044).
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Sequence
from dataclasses import replace
from typing import Final

from wingman_core.domain.errors import AmbiguousWriteError, GitError, GitUnavailableError
from wingman_core.domain.users import User
from wingman_core.ports.clock import Clock, system_clock
from wingman_day1.application.addon_installs import AddonAsk, install_each
from wingman_day1.application.clusters import ClusterFile, ClusterService
from wingman_day1.application.drift import DriftService
from wingman_day1.application.imports.describe import day2_message, import_summary
from wingman_day1.application.imports.plan import (
    ImportCandidate,
    ImportedCluster,
    ImportFailure,
    ImportPick,
    ImportPreview,
    ImportResult,
    ImportStatus,
    positional_warnings,
    relinked_addons,
    require_picks,
)
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain.changes import ClusterAction, ClusterChange
from wingman_day1.domain.cluster_header import Provenance
from wingman_day1.domain.cluster_text import with_header
from wingman_day1.domain.errors import InvalidInputError, StaleError, UneditableFileError
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.specs import ClusterSpec
from wingman_day1.ports.changes import ClusterProvisioner
from wingman_day1.ports.day2 import Day2Installs

logger = logging.getLogger(__name__)

MAX_IMPORT_CONCURRENCY: Final = 8
"""Picks read and compared with the flavor at once."""
MAX_OPEN_CONCURRENCY: Final = 4
"""Import merge requests opened at once (ADR-0044).

Each is a commit and an MR, about a second on GitLab: fifty in a row can
outlast the proxy's 60 s, and a request cut while day1 goes on opening
invites a retry that opens each cluster's MR twice. Four at a time keeps a
full import near fifteen seconds without many writes on GitLab at once.
"""


class ImportService:
    """Preview and propose linking existing clusters to a flavor."""

    def __init__(
        self,
        clusters: ClusterService,
        specs: SpecCatalog,
        drift: DriftService,
        machine_configs: MachineConfigService,
        provisioner: ClusterProvisioner,
        day2: Day2Installs | None = None,
        *,
        clock: Clock = system_clock,
    ) -> None:
        """Read clusters and flavors, compare them, and propose through ``provisioner``.

        ``day2`` opens each opened cluster's missing add-ons' MRs; ``clock``
        times how long day2 may still be asked (``addon_installs.ASK_BUDGET``).
        """
        self._clusters = clusters
        self._specs = specs
        self._drift = drift
        self._machine_configs = machine_configs
        self._provisioner = provisioner
        self._day2 = day2
        self._clock = clock

    async def preview(self, flavor: str, refs: Sequence[ClusterRef]) -> ImportPreview:
        """Each picked cluster against the flavor: whether it can join, and what differs."""
        spec = await self._specs.get(flavor)
        require_picks(refs)
        catalog = await self._machine_configs.catalog()
        limit = asyncio.Semaphore(MAX_IMPORT_CONCURRENCY)

        async def one(ref: ClusterRef) -> ImportCandidate:
            async with limit:
                cluster = await self._clusters.get(ref)
                drift = await self._drift.against(cluster, spec, catalog)
            status, problems = self._status(cluster, spec, relink=False)
            return ImportCandidate(cluster, status, drift, tuple(problems))

        candidates = await asyncio.gather(*(one(ref) for ref in refs))
        return ImportPreview(
            flavor,
            spec.metadata.version,
            tuple(candidates),
            tuple(positional_warnings(spec)),
        )

    async def import_clusters(
        self,
        flavor: str,
        picks: Sequence[ImportPick],
        *,
        spec_version: str,
        user: User,
    ) -> ImportResult:
        """One day1 MR per picked cluster that links it to the flavor; none if any pick is refused.

        Every pick is checked before anything opens: the flavor's version, no
        file changed since the ``last_commit_id`` the preview showed (the
        commit it was read at, ADR-0035), and each cluster's status. Then each
        cluster's MR opens on its own. Its commit carries that
        ``last_commit_id``, so a file that moves in between fails only its own
        MR (ADR-0006); a failure is reported beside the MRs that opened, never
        retried. Then day2 is asked for each opened cluster's missing add-ons.
        """
        started = self._clock()
        spec = await self._specs.get(flavor)
        if spec.metadata.version != spec_version:
            raise StaleError(
                f"flavor {flavor} is now v{spec.metadata.version}, not v{spec_version}; "
                "preview the import again"
            )
        require_picks([p.ref for p in picks])
        clusters = await asyncio.gather(*(self._clusters.get(p.ref) for p in picks))
        moved = await asyncio.gather(
            *(self._clusters.changed_since(p.ref, p.last_commit_id) for p in picks)
        )
        stale = [
            f"{c.ref.name} ({pick.last_commit_id[:8]} → {c.last_commit_id[:8]})"
            for pick, c, changed in zip(picks, clusters, moved, strict=True)
            if changed
        ]
        if stale:
            raise StaleError(
                f"changed since the preview: {', '.join(stale)}; preview the import again"
            )
        problems: list[str] = []
        contents: list[str] = []
        for pick, cluster in zip(picks, clusters, strict=True):
            status, found = self._status(cluster, spec, relink=pick.relink)
            if (
                status is ImportStatus.REFUSED
                or status is ImportStatus.LINKED
                or (status is ImportStatus.RELINK and not pick.relink)
            ):
                problems += found
                continue
            provenance = Provenance(flavor, spec_version, relinked_addons(cluster, spec))
            contents.append(with_header(cluster.content, provenance))
        if problems:
            raise InvalidInputError(
                f"these clusters cannot be imported into flavor {flavor}", problems
            )
        catalog = await self._machine_configs.catalog()
        drifts = await asyncio.gather(*(self._drift.against(c, spec, catalog) for c in clusters))
        changes = [
            ClusterChange(
                ClusterAction.IMPORT,
                cluster.ref,
                user,
                import_summary(flavor, spec_version, cluster, drift),
                content=content,
                last_commit_id=pick.last_commit_id,
                spec_name=flavor,
                spec_version=spec_version,
            )
            for pick, cluster, drift, content in zip(picks, clusters, drifts, contents, strict=True)
        ]
        outcomes = await self._open_each(changes, user=user)
        opened = [o for o in outcomes if isinstance(o, ImportedCluster)]
        missing = {c.ref: d for c, d in zip(clusters, drifts, strict=True)}
        asks = [
            AddonAsk(
                o.cluster,
                missing[o.cluster].addon_drift,
                missing[o.cluster].error,
                day2_message(flavor, spec_version, o),
            )
            for o in opened
        ]
        answers = await install_each(
            self._day2, asks, as_user=user, clock=self._clock, started=started
        )
        return ImportResult(
            flavor,
            spec_version,
            opened=tuple(replace(o, addons=a) for o, a in zip(opened, answers, strict=True)),
            failed=tuple(o for o in outcomes if isinstance(o, ImportFailure)),
        )

    async def _open_each(
        self, changes: Sequence[ClusterChange], *, user: User
    ) -> list[ImportedCluster | ImportFailure]:
        """Each change's MR, a few at a time, in order; once GitLab does not answer, no more start.

        A cluster's failure is its own: a moved file or a refused write fails
        that MR and the others open. GitLab unreachable, or leaving a write
        unconfirmed, is different: the MRs not started yet would wait on it
        too, so they are not sent and say why.
        """
        limit = asyncio.Semaphore(MAX_OPEN_CONCURRENCY)
        unanswered: list[str] = []

        async def one(change: ClusterChange) -> ImportedCluster | ImportFailure:
            ref = change.cluster
            async with limit:
                if unanswered:
                    return ImportFailure(
                        ref,
                        GitUnavailableError(
                            f"not sent: GitLab did not answer for {unanswered[0]}, so no more "
                            "merge requests were started; import this cluster again"
                        ),
                    )
                try:
                    result = await self._provisioner.apply(change)
                except GitError as exc:
                    if isinstance(exc, GitUnavailableError | AmbiguousWriteError):
                        unanswered.append(ref.name)
                    event = {
                        "user": user.username,
                        "cluster": ref.name,
                        "spec": change.spec_name or "",
                        "error": type(exc).__name__,
                    }
                    logger.warning(
                        "import merge request not opened: %s: %s",
                        " ".join(f"{k}={v}" for k, v in event.items()),
                        exc,
                        extra={"event": "import_mr_not_opened", **event},
                    )
                    return ImportFailure(ref, exc)
            return ImportedCluster(ref, result.merge_request)

        return list(await asyncio.gather(*(one(change) for change in changes)))

    @staticmethod
    def _status(
        cluster: ClusterFile, spec: ClusterSpec, *, relink: bool
    ) -> tuple[ImportStatus, list[str]]:
        name, flavor = cluster.ref.name, spec.metadata.name
        linked = cluster.provenance.spec_name
        try:
            with_header(cluster.content, Provenance(flavor, spec.metadata.version))
        except UneditableFileError as exc:
            return ImportStatus.REFUSED, [f"{name}: {exc}: {'; '.join(exc.problems)}"]
        if linked == flavor:
            return ImportStatus.LINKED, [
                f"{name}: already follows flavor {flavor} "
                f"v{cluster.provenance.spec_version or '?'}; sync it instead"
            ]
        if linked:
            if relink:
                return ImportStatus.RELINK, []
            return ImportStatus.RELINK, [
                f"{name}: follows flavor {linked} v{cluster.provenance.spec_version or '?'}; "
                f"send relink: true to link it to {flavor} instead"
            ]
        return ImportStatus.READY, []
