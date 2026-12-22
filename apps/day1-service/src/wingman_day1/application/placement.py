"""MCE placement: the candidates for a new cluster, their numbers, and the pick (ADR-0050).

The rule is pure (``wingman_day1.domain.placement``); this reads what it
needs:

- the candidates and the versions each hosts, from the day1 repo (ADR-0034);
- each candidate's clusters and this owner's, from its cluster files and the
  provision-cluster workflow's open merge requests that create a cluster
  there (each MR's diff says where, and its file says the owner);
- each candidate's free pods, from its own nodes and pods, read when asked
  (a cache of seconds, shared; never the minutes another source would be);
- whether each candidate has every InfraEnv the new cluster's nodepools name
  (its InfraEnvs, and those its Agents are registered in), and, for
  information, their spares: its free Agents there, joined to server-scan's
  servers, less the used ones (a used-Agent label: herzi retires them,
  ``used_agents``). A new cluster's nodes are servers herzi installs; the
  spares are kept for repairs (ADR-0050's 2026-12-04 amendment). The needs
  come from the form (each nodepool's InfraEnvs and replicas), else from the
  flavor's presets, and at create from the rendered file; a nodepool that
  draws from several InfraEnvs needs ``a + b`` (ADR-0064);
- each candidate's spare servers, from server-scan's fleet rows (cached as
  for the nodes view).

Without live MCE reads (no hub: ``CLUSTER_STATUS_ENABLED`` off) placement
still runs, on the day1 repo and server-scan: the free pods, the InfraEnvs of
each server pool and the hub read are ``not_checked`` and do not block a pick.

A source that cannot be read makes its numbers unknown, never zero: an MCE
whose nodes or pods cannot be read fails the ``readable`` check; server-scan
not answering makes every spare count unknown. The day1 repo itself must be
read, so its errors propagate.
"""

from __future__ import annotations

import asyncio
import hashlib
from collections import OrderedDict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from wingman_core.domain.errors import GitError, NotFoundError
from wingman_core.domain.merge_request import MergeRequest
from wingman_day1.application.placement_hub import read_free_pods, read_pools
from wingman_day1.application.placement_inputs import (
    Need,
    added_text,
    file_needs,
    mador_of,
    need_problems,
    owner_problems_of,
    preset_needs,
)
from wingman_day1.application.provision_mrs import provision_merge_requests
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.application.tree import Day1Tree, read_tree
from wingman_day1.domain.cluster_file import load_values
from wingman_day1.domain.errors import (
    InvalidInputError,
    ServerScanUnavailableError,
)
from wingman_day1.domain.kind_names import customer_mces, require_customer_mce
from wingman_day1.domain.mce_capacity import (
    pool_supply,
    spare_servers,
    summed_needs,
)
from wingman_day1.domain.names import Env, describe_mce
from wingman_day1.domain.openshift_versions import bare_release, is_release
from wingman_day1.domain.paths import ClusterRef, parse_hosted_clusters_path
from wingman_day1.domain.placement import Placement, place
from wingman_day1.domain.placement_admission import Admission, Choice, Decision, admit
from wingman_day1.domain.placement_checks import McePicture, PlacementInputs
from wingman_day1.domain.servers import ServerRow
from wingman_day1.domain.used_agents import HERZI_LABEL
from wingman_day1.integrations.server_scan.ports import ServerInventory
from wingman_day1.ports.hub import HubApi
from wingman_day1.ports.repos import RepoReads

MAX_OWNERS: Final = 4096
"""Owners kept, by file content; a production repo has a few hundred cluster files."""
SERVER_SCAN_OFF: Final = (
    "server-scan is not configured (SERVER_SCAN_URL), so available servers are unknown."
)

Record = Callable[[Decision], None]


@dataclass(frozen=True, slots=True)
class OpenCreate:
    """An open merge request that creates a cluster (Wingman's or the workflow's): where, whose."""

    ref: ClusterRef
    owner: str | None


class PlacementService:
    """Reads what the placement rule needs, and checks a create's choice against it."""

    def __init__(
        self,
        day1: RepoReads,
        sites: SiteCatalog,
        hub: HubApi | None,
        *,
        inventory: ServerInventory | None,
        min_free_pods: int,
        specs: SpecCatalog | None = None,
        infraenv_namespace: str | None = None,
        scan_names: Mapping[str, str] | None = None,
        record: Record | None = None,
        used_agent_labels: Sequence[str] = (HERZI_LABEL,),
    ) -> None:
        """``hub`` should be cached for seconds only; ``inventory`` is server-scan, if configured.

        ``hub`` is ``None`` when live MCE reads are off: placement then decides
        on the day1 repo and server-scan, and says what it did not check.

        ``specs`` gives a flavor's preset nodepools when the form sends no
        needs. ``infraenv_namespace`` (``MCE_INFRAENV_NAMESPACE``) is where the
        Agents are listed; ``None`` lists them across the hub. ``scan_names``
        maps a day1 MCE folder to the name server-scan gives it, where they
        differ (none do yet: they are matched exactly). ``record`` counts each
        create's decision (the metric). A free Agent carrying one of
        ``used_agent_labels`` (``WorkflowKeys.used_agent_labels``) is no free server.
        """
        self._day1 = day1
        self._sites = sites
        self._hub = hub
        self._inventory = inventory
        self._min_free_pods = min_free_pods
        self._specs = specs
        self._infraenv_namespace = infraenv_namespace or None
        self._scan_names = dict(scan_names or {})
        self._record = record
        self._used_labels = tuple(used_agent_labels)
        self._owners: OrderedDict[bytes, str | None] = OrderedDict()

    @property
    def min_free_pods(self) -> int:
        """``PLACEMENT_MIN_FREE_PODS``."""
        return self._min_free_pods

    async def place(
        self,
        *,
        site: str,
        env: Env,
        version: str | None = None,
        owner: str | None = None,
        flavor: str | None = None,
        needs: Sequence[Need] | None = None,
    ) -> Placement:
        """Every candidate at ``site`` for ``env``, checked and ranked, and the pick.

        ``needs`` are the nodepools' ``(InfraEnv, replicas)``; ``None`` takes
        the flavor's presets. An unknown site or flavor is
        ``ResourceNotFoundError``; a version that is not a release, an owner
        that is not a mador number, or a need that is not a server pool with 1
        to 1000 replicas, is ``InvalidInputError``.
        """
        problems = owner_problems_of(owner)
        if version is not None and not is_release(version):
            problems.append(f"version: {version!r} is not an OpenShift release like 4.18.22")
        problems += need_problems(needs or [])
        if problems:
            raise InvalidInputError("the placement's inputs are not acceptable", problems)
        if needs is None:
            needs = await self._flavor_needs(flavor)
        candidates = customer_mces(
            await self._sites.mce_names(site), site=site, env=env, prefix=self._sites.site_prefix
        )
        inputs = PlacementInputs(
            site=site,
            env=env,
            version=bare_release(version) if version is not None else None,
            owner=owner,
            flavor=flavor,
            min_free_pods=self._min_free_pods,
            needs=summed_needs(needs),
        )
        tree, (opens, open_problems), (rows, scan_error) = await asyncio.gather(
            read_tree(self._day1), self._open_creates(), self._fleet()
        )
        pictures = await asyncio.gather(
            *(
                self._picture(mce, inputs, tree=tree, opens=opens, rows=rows, scan_error=scan_error)
                for mce in candidates
            )
        )
        return place(
            inputs,
            pictures,
            problems=open_problems,
            server_scan_error=scan_error,
            live_reads=self._hub is not None,
        )

    async def admit(
        self, ref: ClusterRef, content: str, choice: Choice | None, *, flavor: str
    ) -> Admission:
        """Check a new cluster file's MCE against the rule, for its own version and owner.

        Raises ``InvalidInputError`` (422) for an MCE that fails a check, or an
        override without a reason, and ``PlacementChangedError`` (409) when the
        form's pick is no longer the pick.
        """
        values = load_values(content)
        require_customer_mce(ref.mce)
        prefix = self._sites.site_prefix
        env = describe_mce(ref.mce, site=ref.site, prefix=prefix).env
        if env is None:
            raise InvalidInputError(
                f"MCE {ref.mce!r} does not follow ocp4-<env>-mce-{prefix}{ref.site}-<letter>, so "
                "it is never a placement candidate"
            )
        version = str(values.get("mastertag") or "").strip() or None
        placement = await self.place(
            site=ref.site,
            env=env,
            version=version if version and is_release(version) else None,
            owner=mador_of(content),
            flavor=flavor,
            needs=[n for n in file_needs(content) if not need_problems([n])],
        )
        return admit(placement, ref.mce, choice)

    def record(self, decision: Decision) -> None:
        """Count a create's decision (``wingman_placement_decisions_total``)."""
        if self._record is not None:
            self._record(decision)

    # ── Reads ───────────────────────────────────────────────────────────────

    async def _picture(
        self,
        mce: str,
        inputs: PlacementInputs,
        *,
        tree: Day1Tree,
        opens: Sequence[OpenCreate],
        rows: Sequence[ServerRow] | None,
        scan_error: str | None,
    ) -> McePicture:
        files = [ref for ref in tree.clusters if (ref.site, ref.mce) == (inputs.site, mce)]
        here = [o for o in opens if (o.ref.site, o.ref.mce) == (inputs.site, mce)]
        versions, owners, (pods, hub_error), (pools, agents_error) = await asyncio.gather(
            self._sites.openshift_versions(mce),
            asyncio.gather(*(self._owner_of(ref) for ref in files)),
            read_free_pods(self._hub, mce),
            read_pools(self._hub, mce, inputs.needs, namespace=self._infraenv_namespace),
        )
        agents, infra_envs = pools
        owner_clusters = None
        if inputs.owner is not None:
            every = [*owners, *(o.owner for o in here)]
            owner_clusters = sum(1 for found in every if found == inputs.owner)
        spare, spare_detail = None, scan_error
        if rows is not None:
            spare = spare_servers(rows, self._scan_names.get(mce, mce))
            if spare is None:
                spare_detail = (
                    f"server-scan names no server for {mce}, so its available servers are unknown."
                )
        return McePicture(
            mce=mce,
            versions=versions,
            clusters=len(files) + len(here),
            open_creates=len(here),
            owner_clusters=owner_clusters,
            spare=spare,
            spare_detail=spare_detail,
            pods=pods,
            hub_error=hub_error,
            server_pools=(
                pool_supply(
                    inputs.needs,
                    agents,
                    rows,
                    infra_envs=infra_envs,
                    server_scan=self._inventory is not None,
                    used_labels=self._used_labels,
                )
                if self._hub is not None
                else ()
            ),
            agents_error=agents_error,
            live=self._hub is not None,
        )

    async def _flavor_needs(self, flavor: str | None) -> list[Need]:
        """The flavor's preset nodepools that name an InfraEnv; none without a flavor."""
        if flavor is None or self._specs is None:
            return []
        spec = await self._specs.get(flavor)
        needs = preset_needs(spec.presets().get("nodepools"))
        return [n for n in needs if not need_problems([n])]

    async def _owner_of(self, ref: ClusterRef) -> str | None:
        try:
            content = (await self._day1.read(ref.path)).content
        except NotFoundError:
            return None  # removed between the tree listing and the read
        return self._mador(content)

    def _mador(self, content: str) -> str | None:
        """The file's mador, parsed once per distinct text."""
        key = hashlib.sha256(content.encode()).digest()
        if key in self._owners:
            self._owners.move_to_end(key)
            return self._owners[key]
        found = self._owners[key] = mador_of(content)
        if len(self._owners) > MAX_OWNERS:
            self._owners.popitem(last=False)
        return found

    async def _open_creates(self) -> tuple[list[OpenCreate], list[str]]:
        """Every open MR that creates a cluster, where its file goes, and whose it is.

        The provision-cluster workflow's, by their branch (ADR-0042's amendment).
        """
        creates = [p.merge_request for p in await provision_merge_requests(self._day1)]
        found = await asyncio.gather(*(self._open_create(mr) for mr in creates))
        return (
            [o for o, _ in found if o is not None],
            [problem for _, problem in found if problem is not None],
        )

    async def _open_create(self, mr: MergeRequest) -> tuple[OpenCreate | None, str | None]:
        try:
            diffs = await self._day1.merge_request_diff(mr)
        except GitError as exc:
            return (
                None,
                f"Open merge request {mr.web_url} could not be read, so it is not counted: {exc}",
            )
        for diff in diffs:
            entry = parse_hosted_clusters_path(diff.new_path) if diff.new_file else None
            if entry is not None and entry.cluster is not None:
                return OpenCreate(entry.cluster, self._mador(added_text(diff))), None
        return None, (
            f"Open merge request {mr.web_url} adds no cluster file yet (GitLab may still be "
            "computing its diff), so it is not counted."
        )

    async def _fleet(self) -> tuple[list[ServerRow] | None, str | None]:
        if self._inventory is None:
            return None, SERVER_SCAN_OFF
        try:
            return await self._inventory.rows(), None
        except ServerScanUnavailableError as exc:
            return None, f"server-scan could not be read, so available servers are unknown: {exc}"
