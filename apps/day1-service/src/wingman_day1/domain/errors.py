"""Errors the day1 domain and its ports raise.

They carry no HTTP status: the API layer maps each one to an RFC 9457
problem (ADR-0004). Git errors are ``wingman_core.domain.errors`` types and
are translated by the core handlers.
"""

from __future__ import annotations

from collections.abc import Sequence


class Day1Error(Exception):
    """Base class for day1 domain errors."""


class InvalidInputError(Day1Error):
    """A request is well-formed but breaks a day1 rule; ``problems`` lists each one."""

    def __init__(self, message: str, problems: Sequence[str] = ()) -> None:
        """``message`` summarizes; ``problems`` are the individual findings."""
        super().__init__(message)
        self.problems: tuple[str, ...] = tuple(problems)


class InvalidClusterFileError(InvalidInputError):
    """A cluster values file (rendered or edited) breaks the values-file contract."""


class UneditableFileError(InvalidInputError):
    """Wingman cannot change a cluster file's text safely; a person edits it by hand."""


class RenderError(InvalidInputError):
    """The cluster template could not be rendered with the given inputs."""


class InvalidSpecError(InvalidInputError):
    """A spec document is not a valid ClusterSpec."""


class InvalidPolicyError(InvalidInputError):
    """A ``policies/<name>.yaml`` document is not a valid Policy (ADR-0076)."""


class PolicyLimitError(InvalidInputError):
    """A change takes a cluster or an MCE over a limit policy, or further over it (ADR-0076)."""


class ConfigInUseError(InvalidInputError):
    """A config file to delete is named by something now; ``problems`` says what (ADR-0077)."""


class InvalidNodepoolDefaultsError(InvalidInputError):
    """``nodepool-defaults.yaml`` exists but is not a valid defaults document."""


class ResourceNotFoundError(Day1Error):
    """A site, MCE, cluster, spec or commit that the request names does not exist."""


class AlreadyInUseError(Day1Error):
    """The name is taken: a cluster or spec exists, or an open MR already creates it."""


class AmbiguousNameError(Day1Error):
    """A bare cluster name matches clusters under more than one MCE."""


class StaleError(Day1Error):
    """What the caller read has changed since: a spec version, a file, a reviewed MR."""


class PlacementChangedError(StaleError):
    """The form showed one MCE as Wingman's pick, and the pick is now another (ADR-0050)."""

    def __init__(self, message: str, *, pick: str) -> None:
        """``pick`` is Wingman's pick now."""
        super().__init__(message)
        self.pick = pick


# ── MCE hub API (cluster status, InfraEnvs) ──────────────────────────────────


class HubError(Day1Error):
    """Base class for errors reading an MCE hub's Kubernetes API."""


class HubNotConfiguredError(HubError):
    """Wingman has no credentials (or no address) for this MCE."""


class HubObjectNotFoundError(HubError):
    """The HostedCluster (or namespace) does not exist on the hub."""


class HubDeniedError(HubError):
    """The hub refused Wingman's token (401) or its permissions (403)."""


class HubUnavailableError(HubError):
    """The hub could not be reached, timed out or answered with a server error."""


# ── Login and other services ─────────────────────────────────────────────────


class IdentityError(Day1Error):
    """A login was refused: OpenShift rejected the code or token, or the dev secret is wrong."""


class IdentityUnavailableError(IdentityError):
    """OpenShift OAuth could not be reached or answered with a server error."""


class LoginRefusedError(Day1Error):
    """The person is who they say, but no Wingman group lets them in."""


class Day2UnavailableError(Day1Error):
    """The day2 service could not answer, so addon state is unknown (never "none")."""


# ── server-scan and the workflows orchestrator (cluster nodes, ADR-0038) ─────


class ServerScanError(Day1Error):
    """Base class for errors reading server-scan, or writing a server's maintenance to it."""


class ServerScanUnavailableError(ServerScanError):
    """server-scan could not be reached or answered with an error: nodes are unknown, not none."""


class ServerScanDeniedError(ServerScanUnavailableError):
    """server-scan refused Wingman's viewer token (401 or 403): a deployment problem."""


class ServerScanNotConfiguredError(ServerScanError):
    """This deployment has no server-scan (``SERVER_SCAN_URL`` is empty)."""


class ServerNotFoundError(ServerScanError):
    """server-scan has no server with this id."""


class NodeNotInClusterError(Day1Error):
    """server-scan does not place the server in the cluster the request names."""


class WorkflowsError(Day1Error):
    """Base class for errors talking to the workflows orchestrator."""


class WorkflowsNotConfiguredError(WorkflowsError):
    """This deployment has no orchestrator (``WORKFLOWS_API_URL`` is empty)."""


class WorkflowsUnavailableError(WorkflowsError):
    """The orchestrator could not be reached or answered with an error; nothing was started."""


class WorkflowRefusedError(WorkflowsUnavailableError):
    """The orchestrator refused the request as invalid (a 4xx); nothing was started."""


class UninstallAlreadyRunningError(WorkflowsError):
    """The orchestrator already runs an uninstall of this server (its 409)."""


class AmbiguousStartError(WorkflowsError):
    """A start was sent but its outcome is unknown: the run may exist. Never retried (ADR-0006)."""


class ProvisionAlreadyRunningError(AlreadyInUseError):
    """The orchestrator already runs a provision of this cluster (its 409, ADR-0042)."""


class ProvisionRefusedError(InvalidInputError):
    """The orchestrator refused the name or the file of a provision (its 422); nothing started."""


class UpgradeAlreadyRunningError(WorkflowsError):
    """The cluster already has an open upgrade-cluster run (the orchestrator's 409, ADR-0055)."""


class UpgradeRefusedError(InvalidInputError):
    """The orchestrator refused an upgrade's body (its 422); nothing started."""


class UpgradeDecisionRefusedError(WorkflowsError):
    """The run was not waiting for that decision (its validator's 409); the message is its words."""


class UpgradeTargetsRefusedError(WorkflowsError):
    """The workflow cannot use the cluster's file or the upgrade rules (its 409 to the targets)."""


class AmbiguousDecisionError(WorkflowsError):
    """A decision was sent but its outcome is unknown: it may have landed. Never retried."""


class AddServerAlreadyRunningError(WorkflowsError):
    """The orchestrator's 409 to adding servers: a named one installing, or every slot busy."""


class AddServerRefusedError(InvalidInputError):
    """The orchestrator refused a request to add servers (its 422); nothing started (ADR-0057)."""


class ScaleAlreadyRunningError(WorkflowsError):
    """The orchestrator's 409 to a scale: a run, or an upgrade, of the cluster runs (ADR-0062)."""


class ScaleRefusedError(InvalidInputError):
    """The orchestrator refused a scale's body (its 422); nothing started (ADR-0062)."""


class MceWorkflowAlreadyRunningError(AlreadyInUseError):
    """The orchestrator already creates that MCE, or joins that server to it (its 409, ADR-0082)."""


class MceWorkflowRefusedError(InvalidInputError):
    """The orchestrator refused an MCE's create or a node (its 422); nothing started (ADR-0082)."""


# ── segments-manager (a cluster's EPG, checked against Git; ADR-0039) ────────


class SegmentsManagerUnavailableError(Day1Error):
    """segments-manager could not be reached or answered with an error: the EPG is unknown."""


# ── Another network, imported over the metrics bridge (ADR-0081) ─────────────


class NetworkNotImportedError(Day1Error):
    """A network this install imports, with no copy held yet: none since the process started."""


class ReadOnlyNetworkError(Day1Error):
    """A write reached a use case over another network's copy: it is read-only here."""
