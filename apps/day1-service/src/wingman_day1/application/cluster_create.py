"""A new hosted cluster: its name, its file, and the provision-cluster workflow (ADR-0042).

A create starts the platform's provision-cluster workflow with the new file,
which reserves the segment and opens the merge request (ADR-0042). The file
is rendered from the shared template, then checked against the values-file
contract before anything is written (ADR-0012), its name against the naming
rules (ADR-0014), and its release against what the MCE can host (ADR-0034),
and, with placement on, its MCE against the placement rule (ADR-0050). The
spec's locked values are used and may not be sent different (ADR-0026), its
owners must be numbers (ADR-0028), its machine configs must resolve by the
day1 CI's rule, and the cluster's network config entry is expanded to the
name the CI reads before the template renders (ADR-0027). Tuning profiles
must be in ``tuning/`` (ADR-0061), image mirrors usable (ADR-0063), other
InfraEnvs allowed (ADR-0064), scale-down policies known (ADR-0062), excluded
Agent labels the deployment's (ADR-0065), each written as given
(``rendered_file``), and its nodes within every limit policy (ADR-0076).
The nodepools are the flavor's logical nodepools, each named as the flavor
names it (ADR-0075, ``flavor_nodepools``).
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import dataclass, field

from wingman_core.domain.users import User
from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.placement import PlacementService
from wingman_day1.application.placement_log import log_placement
from wingman_day1.application.policy_catalog import PolicyCatalog
from wingman_day1.application.provision_mrs import provision_merge_requests
from wingman_day1.application.sites import SiteCatalog
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.application.tree import read_tree
from wingman_day1.domain import flavor_nodepools, rendered_file
from wingman_day1.domain.cluster_file import NO_WORKFLOW_KEYS, WorkflowKeys, load_values
from wingman_day1.domain.cluster_header import Provenance, with_provenance
from wingman_day1.domain.errors import (
    AlreadyInUseError,
    InvalidInputError,
    ResourceNotFoundError,
    StaleError,
)
from wingman_day1.domain.locks import apply_locks, lock_conflicts
from wingman_day1.domain.machine_configs import (
    MachineConfigCatalog,
)
from wingman_day1.domain.names import (
    HOSTED_CLUSTER_PREFIX,
    HostedClusterNaming,
    NameSuggestion,
    new_cluster_problems,
    suggest_cluster_name,
)
from wingman_day1.domain.openshift_versions import unhostable_problems
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.placement_admission import Admission, Choice, Decision
from wingman_day1.domain.policies import Measure
from wingman_day1.domain.policy_effects import nodes_in
from wingman_day1.domain.specs import ClusterSpec
from wingman_day1.domain.template_inputs import build_inputs, check_inputs
from wingman_day1.domain.tuning_profiles import TuningCatalog
from wingman_day1.domain.workflows import ProvisionRun, provision_workflow_id
from wingman_day1.ports.repos import RepoReads
from wingman_day1.ports.workflows import ProvisionWorkflow

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class CreateCluster:
    """A request to create a cluster from a spec."""

    name: str
    site: str
    mce: str
    spec_name: str
    spec_version: str
    variables: Mapping[str, object] = field(default_factory=dict)
    addon_overrides: Mapping[str, Mapping[str, object]] = field(default_factory=dict)
    """Day2 override values per spec addon, keyed ``team/name``; kept in the file header."""
    placement: Choice | None = None
    """The pick the form showed, and an override's reason (ADR-0050)."""


@dataclass(frozen=True, slots=True)
class RenderedCluster:
    """The file a create hands the provision-cluster workflow."""

    ref: ClusterRef
    content: str
    admission: Admission | None = None
    """The MCE, accepted by the placement rule; ``None`` with placement off."""


class ClusterCreation:
    """A new cluster: its name, its file and its checks, and the provision-cluster run."""

    def __init__(
        self,
        day1: RepoReads,
        sites: SiteCatalog,
        specs: SpecCatalog,
        machine_configs: MachineConfigService,
        *,
        naming: HostedClusterNaming,
        provision: ProvisionWorkflow,
        placement: PlacementService | None = None,
        owned: WorkflowKeys = NO_WORKFLOW_KEYS,
        policies: PolicyCatalog | None = None,
    ) -> None:
        """Read through ``day1`` (cached); start runs through ``provision`` (ADR-0042).

        With ``placement``, a new cluster's MCE must pass the placement rule
        (ADR-0050). ``owned``: the keys a workflow owns, which the rendered
        file leaves alone. With ``policies``, a new cluster over a
        ``cluster-nodes`` limit is refused (ADR-0076).
        """
        self._day1 = day1
        self._sites = sites
        self._specs = specs
        self._machine_configs = machine_configs
        self._naming = naming
        self._provision = provision
        self._placement = placement
        self._owned = owned
        self._policies = policies

    async def suggest_name(self, *, site: str, mce: str, flavor: str) -> NameSuggestion:
        """A free name for a new cluster from ``flavor`` under ``site``/``mce`` (ADR-0040).

        Taken are every cluster file under any site and every open merge
        request of the provision-cluster workflow. Raises
        ``ResourceNotFoundError`` for an unknown site, MCE or flavor.
        """
        await self._sites.require_mce(site, mce)
        spec = await self._specs.get(flavor)
        taken = {ref.name for ref in (await read_tree(self._day1)).clusters}
        taken.update(name for name, _ in await self._open_creates())
        return suggest_cluster_name(
            spec.metadata.name, site=site, mce=mce, taken=taken, naming=self._naming
        )

    async def preview(self, request: CreateCluster) -> RenderedCluster:
        """Render and check a new cluster file without writing anything."""
        return await self._prepare(request, counted=False)

    async def _prepare(self, request: CreateCluster, *, counted: bool) -> RenderedCluster:
        """Render and check a new cluster file; ``counted`` records a refused placement."""
        ref = ClusterRef(request.site, request.mce, request.name)
        await self._sites.require_mce(ref.site, ref.mce)
        problems = new_cluster_problems(ref.name, site=ref.site, mce=ref.mce, naming=self._naming)
        if problems:
            raise InvalidInputError(f"cluster name {ref.name!r} cannot be used", problems)
        await self._require_unused(ref)
        spec = await self._specs.get(request.spec_name)
        if spec.metadata.version != request.spec_version:
            raise StaleError(
                f"spec {request.spec_name} is now v{spec.metadata.version}, not "
                f"v{request.spec_version}; reload the form"
            )
        addons = spec.requested_addons(request.addon_overrides)
        catalog = await self._machine_configs.catalog()
        tuning = await self._machine_configs.tuning()
        content = self._render(ref, spec, request.variables, catalog, tuning)
        await self._require_hostable(ref.mce, content)
        if self._policies is not None:
            await self._policies.require_within(
                Measure.CLUSTER_NODES,
                before=None,
                after=nodes_in(content),
                subject=f"cluster {ref.name}",
            )
        admission = await self._admit(ref, content, request, counted=counted)
        provenance = Provenance(spec.metadata.name, spec.metadata.version, tuple(addons))
        return RenderedCluster(ref, with_provenance(content, provenance), admission)

    async def _admit(
        self, ref: ClusterRef, content: str, request: CreateCluster, *, counted: bool
    ) -> Admission | None:
        """The MCE against the placement rule (ADR-0050); ``None`` with placement off."""
        if self._placement is None:
            return None
        try:
            return await self._placement.admit(
                ref, content, request.placement, flavor=request.spec_name
            )
        except (InvalidInputError, StaleError):
            if counted:
                self._placement.record(Decision.REFUSED)
            raise

    async def create(self, request: CreateCluster, *, user: User) -> ProvisionRun:
        """Start the provision-cluster workflow for a new cluster (ADR-0042).

        The file is rendered and checked as for a preview; the workflow then
        judges it, reserves the segment, pushes it on its own branch with
        ``vlanId`` and ``dhcp_values``, opens the merge request and waits for
        it. Never retried (ADR-0006).
        """
        rendered = await self._prepare(request, counted=True)
        ref = rendered.ref
        logger.info(
            "%s starts provision-cluster for %s in MCE %s (site %s)",
            user.username,
            ref.name,
            ref.mce,
            ref.site,
        )
        if rendered.admission is not None:
            log_placement(rendered.admission, ref, user)
        run = await self._provision.start(
            cluster=ref.name.removeprefix(HOSTED_CLUSTER_PREFIX),
            mce=ref.mce,
            content=rendered.content,
        )
        if rendered.admission is not None and self._placement is not None:
            self._placement.record(rendered.admission.decision)
        return run

    async def provision_run(self, name: str) -> ProvisionRun:
        """The provision run of the cluster file ``<name>.yaml``; 404 when there is none."""
        run = await self._provision.run(provision_workflow_id(name))
        if run is None:
            raise ResourceNotFoundError(f"no provision run for cluster {name!r}")
        return run

    # ── Internals ───────────────────────────────────────────────────────────

    def _render(
        self,
        ref: ClusterRef,
        spec: ClusterSpec,
        variables: Mapping[str, object],
        catalog: MachineConfigCatalog,
        tuning: TuningCatalog,
    ) -> str:
        locks = spec.locks()  # never replicas: a flavor sets none (ADR-0040's 2026-12-03 amendment)
        conflicts = lock_conflicts(variables, locks, flavor=spec.metadata.name)
        names = spec.nodepool_names()  # its logical nodepools (ADR-0075)
        conflicts += flavor_nodepools.create_problems(variables, names, flavor=spec.metadata.name)
        inputs = build_inputs(
            variables=variables,
            cluster_name=ref.name,
            site=ref.site,
            mce=ref.mce,
            openshift_release_version=None,
            presets=spec.presets(),
        )
        inputs, missing = apply_locks(inputs, locks)
        inputs = flavor_nodepools.with_flavor_names(inputs, names)
        problems = check_inputs(inputs)
        if problems:
            raise InvalidInputError("the cluster's inputs are not acceptable", problems)
        return rendered_file.render_new_file(
            spec.spec.day1.template,
            inputs,
            catalog=catalog,
            tuning=tuning,
            owned=self._owned,
            cluster_name=self._naming.for_file(ref.name).cluster_name,
            problems=[*conflicts, *missing],
        )

    async def _require_hostable(self, mce: str, content: str) -> None:
        """The new file's ``mastertag`` must be a release the MCE can host (ADR-0034)."""
        version = str(load_values(content).get("mastertag", ""))
        problems = unhostable_problems(version, await self._sites.openshift_versions(mce))
        if problems:
            raise InvalidInputError(f"OpenShift {version} is not offered on MCE {mce}", problems)

    async def _require_unused(self, ref: ClusterRef) -> None:
        """Cluster names are unique across the whole repo, and across open provision MRs."""
        existing = (await read_tree(self._day1)).find(ref.name)
        if existing:
            where = existing[0]
            raise AlreadyInUseError(
                f"cluster {ref.name!r} already exists under {where.site}/{where.mce}"
            )
        for name, web_url in await self._open_creates():
            if name == ref.name:
                raise AlreadyInUseError(
                    f"an open merge request already creates cluster {ref.name!r}: {web_url}"
                )

    async def _open_creates(self) -> list[tuple[str, str]]:
        """``(cluster name, MR URL)`` of every open MR that creates a cluster.

        The provision-cluster workflow's, by their branch, whoever started the
        run (ADR-0042's amendment).
        """
        provisions = await provision_merge_requests(self._day1)
        return [(p.stem, p.merge_request.web_url) for p in provisions]
