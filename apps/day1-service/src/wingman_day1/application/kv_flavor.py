"""The KV clusters' flavor, read by its name, and a new KV cluster's file from it.

ADR-0069's 2026-12-19 amendment: ``DAY1_KV_FLAVOR`` names the flavor
(``kv``), and its newest version builds a new KV cluster's file
(``domain/kv_flavor.py``) the way a tenant's create from a flavor does
(``cluster_create``): its presets under the variables, its locks checked and
applied, its logical nodepool's name, ``rendered_file.render_new_file`` with
every check, then the provenance header (``specName``, ``specVersion``,
``wingmanAddons``), so the cluster follows the flavor from its first commit
and its add-ons are installed after the merge as a tenant's are (ADR-0016,
ADR-0044's amendment). No flavor of that name is the fallback, the model
alone (ADR-0069 §1), said in the draft; a flavor that cannot be read is a
problem, never a fallback.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum

from wingman_core.domain.cluster_kinds import HostedClusterKind
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain import flavor_nodepools
from wingman_day1.domain.cluster_file import WorkflowKeys
from wingman_day1.domain.cluster_header import Provenance, with_provenance
from wingman_day1.domain.errors import InvalidInputError, InvalidSpecError, ResourceNotFoundError
from wingman_day1.domain.kv_create import KvModel, KvPool
from wingman_day1.domain.kv_flavor import kv_flavor_inputs, shape_problems
from wingman_day1.domain.locks import apply_locks, lock_conflicts
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.rendered_file import render_new_file
from wingman_day1.domain.specs import ClusterSpec
from wingman_day1.domain.template_inputs import build_inputs, check_inputs
from wingman_day1.domain.tuning_profiles import TuningCatalog


class FlavorStatus(StrEnum):
    """Whether the KV flavor builds the draft."""

    USED = "used"
    MISSING = "missing"
    """No flavor of that name: the model alone, as before (the draft says so)."""
    UNREADABLE = "unreadable"
    """It exists but does not parse: a problem, never a fallback."""


@dataclass(frozen=True, slots=True)
class KvFlavor:
    """The KV flavor as read for a draft."""

    name: str
    status: FlavorStatus
    spec: ClusterSpec | None = None
    problems: tuple[str, ...] = ()

    @property
    def used(self) -> ClusterSpec | None:
        """The flavor when it builds the draft."""
        return self.spec if self.status is FlavorStatus.USED else None


async def read_kv_flavor(specs: SpecCatalog, name: str) -> KvFlavor:
    """The newest version of the flavor ``name``; its absence and its problems.

    Any other read error (the specs project unreachable) is raised, never
    read as a missing flavor.
    """
    try:
        spec = await specs.get(name)
    except ResourceNotFoundError:
        return KvFlavor(name, FlavorStatus.MISSING)
    except InvalidSpecError as exc:
        problems = (f"flavor {name} cannot be read: {exc}", *exc.problems)
        return KvFlavor(name, FlavorStatus.UNREADABLE, problems=problems)
    return KvFlavor(name, FlavorStatus.USED, spec, tuple(shape_problems(spec)))


@dataclass(frozen=True, slots=True)
class KvRender:
    """What any new KV cluster's file is rendered with."""

    catalog: MachineConfigCatalog
    tuning: TuningCatalog
    owned: WorkflowKeys
    cluster_name: str
    """The new cluster's ``clusterName`` (its network config's name)."""


def flavor_file(
    spec: ClusterSpec,
    ref: ClusterRef,
    pool: KvPool,
    *,
    mastertag: str,
    owner: dict[str, str],
    model: KvModel | None,
    model_cluster: str,
    render: KvRender,
) -> str:
    """The new KV cluster's file from ``spec``, with its header. Raises ``InvalidInputError``."""
    name = spec.metadata.name
    variables = kv_flavor_inputs(spec, pool, owner=owner, model=model, model_cluster=model_cluster)
    locks = spec.locks()  # never replicas: a flavor sets none
    names = spec.nodepool_names()  # its logical nodepool's name (ADR-0075)
    conflicts = lock_conflicts(variables, locks, flavor=name)
    conflicts += flavor_nodepools.create_problems(variables, names, flavor=name)
    inputs = build_inputs(
        variables=variables,
        cluster_name=ref.name,
        site=ref.site,
        mce=ref.mce,
        openshift_release_version=mastertag,
        presets=spec.presets(),
    )
    inputs, missing = apply_locks(inputs, locks)
    inputs = flavor_nodepools.with_flavor_names(inputs, names)
    if problems := check_inputs(inputs):
        raise InvalidInputError("the KV cluster's inputs are not acceptable", problems)
    body = render_new_file(
        spec.spec.day1.template,
        inputs,
        catalog=render.catalog,
        tuning=render.tuning,
        owned=render.owned,
        cluster_name=render.cluster_name,
        problems=[*conflicts, *missing],
        kind=HostedClusterKind.KV,
    )
    addons = tuple(spec.requested_addons({}))  # installed after the merge, as a tenant's
    return with_provenance(body, Provenance(name, spec.metadata.version, addons))
