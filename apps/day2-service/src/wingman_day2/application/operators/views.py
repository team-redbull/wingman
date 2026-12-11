"""What the Operators pages show of a team's operators (ADR-0053).

An operator's page (:class:`OperatorView`): its two files, its OCP-version
pins, and per scope (:class:`ScopeView`) whether it is a default there and how
it stands on each destination (:class:`DestinationView`). A team's list is an
:class:`OperatorSummary` per operator. ``service.OperatorService`` reads them;
:func:`destination_state` is the rule a destination's state follows.
"""

from __future__ import annotations

from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from enum import StrEnum

from wingman_core.domain.git import RepoPath
from wingman_day2.application.apps import LoadedLayer
from wingman_day2.application.catalog import CatalogEntry
from wingman_day2.domain.clusters import ClusterKind, ClusterRef, DefaultsScope
from wingman_day2.domain.deploy_config import TARGET_REVISION, truthy
from wingman_day2.domain.findings import Finding
from wingman_day2.domain.platform import Destination
from wingman_day2.domain.sync_policy import SyncSettings
from wingman_day2.domain.teams import TeamAccess


class DestinationState(StrEnum):
    """How a fleet default stands on one destination of its scope."""

    DEFAULT = "default"
    EXCLUDED = "excluded"
    OWN_DEPLOY = "own-deploy"
    OWN_FOLDER = "own-folder"
    DUPLICATE = "duplicate"
    NONE = "none"
    NOT_RENDERED = "not-rendered"


def destination_state(
    destination: Destination, *, is_default: bool, own: bool, excluded: AbstractSet[str]
) -> DestinationState:
    """How a chart stands on ``destination``, a destination of its scope.

    ``is_default``: the chart is a fleet default of the scope; ``own``: the
    destination has the chart in its own folder (a hub never has); ``excluded``:
    the names the scope's ``exclusions.yaml`` lists for the chart.
    """
    ref = destination.ref
    if not destination.renders:
        return DestinationState.NOT_RENDERED
    if ref.kind is ClusterKind.HUB:
        return DestinationState.DEFAULT if is_default else DestinationState.NONE
    if not is_default:
        return DestinationState.OWN_FOLDER if own else DestinationState.NONE
    opted_out = ref.exclusion_key in excluded
    if own:
        return DestinationState.OWN_DEPLOY if opted_out else DestinationState.DUPLICATE
    return DestinationState.EXCLUDED if opted_out else DestinationState.DEFAULT


@dataclass(frozen=True, slots=True)
class OcpVersionPin:
    """``operators/<chart>/ocp-versions/<v>/``: its files and the revision it pins."""

    version: str
    deploy: LoadedLayer
    values: LoadedLayer

    @property
    def target_revision(self) -> str | None:
        """The pinned ``targetRevision``, if the pin sets one."""
        value = self.deploy.values.get(TARGET_REVISION)
        return str(value) if truthy(value) else None


@dataclass(frozen=True, slots=True)
class ExclusionsView:
    """The scope's ``exclusions.yaml`` as it concerns one chart, read as the platform reads it.

    Wingman never writes it (ADR-0053's amendment); a repo that has one still
    renders and shows as it is.
    """

    file: LoadedLayer
    names: tuple[str, ...]
    unknown_names: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class DestinationView:
    """One destination of a scope, and how the chart's default stands there."""

    ref: ClusterRef
    ocp_version: str | None
    renders: bool
    state: DestinationState
    app_name: str | None
    override: LoadedLayer | None
    shared_with: tuple[ClusterRef, ...]
    own_folder: RepoPath | None
    own_deploy: LoadedLayer | None

    @property
    def deployed(self) -> bool:
        """Whether an app of the chart exists there."""
        return self.app_name is not None


@dataclass(frozen=True, slots=True)
class ScopeView:
    """One scope of an operator: the default there, if any, and every destination of it."""

    scope: DefaultsScope
    is_default: bool
    folder: RepoPath
    values: LoadedLayer
    deploy: LoadedLayer
    sync: SyncSettings
    sync_overridden: bool
    env_files: tuple[tuple[str, LoadedLayer], ...]
    exclusions: ExclusionsView | None
    destinations: tuple[DestinationView, ...]
    unregistered: tuple[ClusterRef, ...]
    last_commit_id: str | None


@dataclass(frozen=True, slots=True)
class OperatorView:
    """One operator of a team."""

    team: str
    chart: str
    access: TeamAccess
    catalog: CatalogEntry | None
    deploy: LoadedLayer
    values: LoadedLayer
    ocp_versions: tuple[OcpVersionPin, ...]
    scopes: tuple[ScopeView, ...]
    findings: tuple[Finding, ...]

    @property
    def in_catalog(self) -> bool:
        """Whether ``operators/<chart>/`` exists."""
        return self.catalog is not None


@dataclass(frozen=True, slots=True)
class DefaultSummary:
    """Where an operator is a default, and how many destinations it reaches and skips."""

    scope: DefaultsScope
    reach: int
    excluded: int


@dataclass(frozen=True, slots=True)
class OperatorSummary:
    """One line of a team's operators list."""

    team: str
    chart: str
    catalog: CatalogEntry | None
    ocp_versions: tuple[str, ...]
    defaults: tuple[DefaultSummary, ...]
    installed_on: int
    warnings: int
    access: TeamAccess
