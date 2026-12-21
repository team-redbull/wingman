"""The metric catalogue. Names and labels are a contract (docs/ops/metrics.md).

Rules, from herzi and server-scan:

- Every name starts with ``wingman_``. Dashboards and alerts depend on the
  names, so a rename is a breaking change.
- Every label value comes from a ``StrEnum`` or a fixed set; anything else is
  recorded as ``other``. Unbounded values (cluster, team, user, MR number,
  path) are never labels: one series per value would grow without end.
- The registry is passed in, never global, so each app and each test has its
  own and nothing leaks between them.
- Outcomes an alert watches are created at zero up front, so "no failures"
  is a 0 rather than an absent series.
"""

from __future__ import annotations

import datetime as dt
from enum import StrEnum
from typing import Final

from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram

from wingman_core.domain.errors import (
    AlreadyExistsError,
    AmbiguousWriteError,
    GitUnavailableError,
    InvalidRequestError,
    NotFoundError,
    NotMergeableError,
    PermissionDeniedError,
    RevisionConflictError,
)

OTHER: Final = "other"
UNMATCHED_ROUTE: Final = "<unmatched>"

_HTTP_METHODS: Final = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"})
_LATENCY_BUCKETS: Final = (0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0)


class Dependency(StrEnum):
    """An external system a service calls."""

    GITLAB = "gitlab"
    KUBERNETES = "kubernetes"
    OPENSHIFT_OAUTH = "openshift_oauth"
    DAY1 = "day1"
    DAY2 = "day2"
    SERVER_SCAN = "server_scan"
    WORKFLOWS = "workflows"
    SEGMENTS_MANAGER = "segments_manager"


class PlacementDecision(StrEnum):
    """How a create came out of day1's MCE placement check (ADR-0050)."""

    PICKED = "picked"
    """Wingman's pick."""
    OVERRIDE = "override"
    """An admin's other choice, with a reason."""
    REFUSED = "refused"
    """An MCE that fails a check, an override without a reason, or a stale pick."""


class Outcome(StrEnum):
    """How a dependency call ended."""

    OK = "ok"
    NOT_FOUND = "not_found"
    ALREADY_EXISTS = "already_exists"
    CONFLICT = "conflict"
    NOT_MERGEABLE = "not_mergeable"
    DENIED = "denied"
    REJECTED = "rejected"
    UNAVAILABLE = "unavailable"
    AMBIGUOUS = "ambiguous"
    ERROR = "error"


ALERTED_OUTCOMES: Final = (Outcome.OK, Outcome.DENIED, Outcome.UNAVAILABLE, Outcome.AMBIGUOUS)
"""Outcomes the alert rules use; their series exist from start-up."""

_OUTCOME_OF: Final[tuple[tuple[type[Exception], Outcome], ...]] = (
    (NotFoundError, Outcome.NOT_FOUND),
    (AlreadyExistsError, Outcome.ALREADY_EXISTS),
    (RevisionConflictError, Outcome.CONFLICT),
    (NotMergeableError, Outcome.NOT_MERGEABLE),
    (PermissionDeniedError, Outcome.DENIED),
    (InvalidRequestError, Outcome.REJECTED),
    (GitUnavailableError, Outcome.UNAVAILABLE),
    (AmbiguousWriteError, Outcome.AMBIGUOUS),
)


class GitLabOperation(StrEnum):
    """One GitLabPort method; the ``operation`` label of GitLab calls."""

    GET_PROJECT = "get_project"
    LIST_GROUP_PROJECTS = "list_group_projects"
    ACCESS_LEVEL = "access_level"
    READ_FILE = "read_file"
    LIST_TREE = "list_tree"
    LIST_BRANCHES = "list_branches"
    GET_BRANCH = "get_branch"
    READ_ARCHIVE = "read_archive"
    CREATE_BRANCH = "create_branch"
    COMMIT = "commit"
    LIST_COMMITS = "list_commits"
    GET_COMMIT = "get_commit"
    COMMIT_DIFF = "commit_diff"
    CREATE_MERGE_REQUEST = "create_merge_request"
    GET_MERGE_REQUEST = "get_merge_request"
    LIST_MERGE_REQUESTS = "list_merge_requests"
    MERGE_REQUEST_DIFF = "merge_request_diff"
    APPROVE_MERGE_REQUEST = "approve_merge_request"
    MERGE_MERGE_REQUEST = "merge_merge_request"
    CLOSE_MERGE_REQUEST = "close_merge_request"
    COMMENT_ON_MERGE_REQUEST = "comment_on_merge_request"


class RolloutTrigger(StrEnum):
    """What started a flavor rollout run (day1, ADR-0044)."""

    MERGE = "merge"
    """Wingman merged the flavor's MR."""
    WEBHOOK = "webhook"
    """The specs project's webhook."""
    RECONCILE = "reconcile"
    """An admin pressed Reconcile."""
    READ = "read"
    """The rollout status was read with work pending."""


class RolloutOutcome(StrEnum):
    """What a flavor rollout did with one cluster's merge request (day1, ADR-0044)."""

    OPENED = "opened"
    """A cluster's rollout MR opened."""
    RECOVERED = "recovered"
    """An MR opened for a branch an earlier run left without one."""
    SUPERSEDED = "superseded"
    """An open MR to an older version was closed for the new one."""
    FAILED = "failed"
    """GitLab refused the write."""
    UNCONFIRMED = "unconfirmed"
    """GitLab did not confirm the write (ADR-0006); checked next run."""
    NOT_SENT = "not_sent"
    """Not started because GitLab stopped answering in this run."""


class KeepWarmOutcome(StrEnum):
    """How a keep-warm round ended (day2, ADR-0041's 2026-12-11 amendment)."""

    OK = "ok"
    """Everything it reads again was read."""
    FAILED = "failed"
    """A read failed; the next round waits longer."""


def outcome_of(error: BaseException | None) -> Outcome:
    """The outcome label for a call that raised ``error`` (``None``: it succeeded)."""
    if error is None:
        return Outcome.OK
    for error_type, outcome in _OUTCOME_OF:
        if isinstance(error, error_type):
            return outcome
    return Outcome.ERROR


def method_label(method: str) -> str:
    """An HTTP method, or ``other`` for anything non-standard."""
    upper = method.upper()
    return upper if upper in _HTTP_METHODS else OTHER


def status_class(status: int) -> str:
    """``2xx`` .. ``5xx``; ``other`` outside 100-599."""
    return f"{status // 100}xx" if 100 <= status <= 599 else OTHER


class WingmanMetrics:
    """Every collector a service exports, registered on one registry."""

    def __init__(
        self, registry: CollectorRegistry, *, component: str, version: str, commit: str
    ) -> None:
        """Register the catalogue on ``registry`` and set the build info."""
        self.registry = registry
        self.build_info = Gauge(
            "wingman_build_info",
            "Always 1; the labels say which build is running.",
            ["component", "version", "commit"],
            registry=registry,
        )
        self.build_info.labels(component=component, version=version, commit=commit).set(1)
        self.http_requests = Counter(
            "wingman_http_requests_total",
            "HTTP requests served, by route template and status class.",
            ["method", "route", "status_class"],
            registry=registry,
        )
        self.http_request_duration = Histogram(
            "wingman_http_request_duration_seconds",
            "Time to serve an HTTP request, by route template.",
            ["method", "route"],
            buckets=_LATENCY_BUCKETS,
            registry=registry,
        )
        self.dependency_requests = Counter(
            "wingman_dependency_requests_total",
            "Calls to an external system, by operation and outcome.",
            ["dependency", "operation", "outcome"],
            registry=registry,
        )
        self.dependency_request_duration = Histogram(
            "wingman_dependency_request_duration_seconds",
            "Time spent in a call to an external system, retries included.",
            ["dependency", "operation"],
            buckets=_LATENCY_BUCKETS,
            registry=registry,
        )
        self.placement_decisions = Counter(
            "wingman_placement_decisions_total",
            "Creates that passed or failed day1's MCE placement check, by decision.",
            ["decision"],
            registry=registry,
        )
        for operation in GitLabOperation:
            for outcome in ALERTED_OUTCOMES:
                self.dependency_requests.labels(Dependency.GITLAB, operation, outcome)
        self.rollout_runs = Counter(
            "wingman_rollout_runs_total",
            "Flavor rollout runs, by what started them.",
            ["trigger"],
            registry=registry,
        )
        self.rollout_merge_requests = Counter(
            "wingman_rollout_merge_requests_total",
            "What flavor rollouts did with each cluster's merge request.",
            ["outcome"],
            registry=registry,
        )
        self.keep_warm_rounds = Counter(
            "wingman_keep_warm_rounds_total",
            "Keep-warm rounds: the reads every page starts from, made again while people use it.",
            ["outcome"],
            registry=registry,
        )
        # Another network's import (day1, ADR-0081): one series per configured network
        self.network_import_ok = Gauge(
            "wingman_network_import_ok",
            "1 while another network's last import succeeded, else 0.",
            ["source_network"],
            registry=registry,
        )
        self.network_import_clusters = Gauge(
            "wingman_network_import_clusters",
            "Clusters in the copy held of another network.",
            ["source_network"],
            registry=registry,
        )
        self.network_import_last_success = Gauge(
            "wingman_network_import_last_success_timestamp_seconds",
            "When another network's import last succeeded, Unix seconds; 0 before the first.",
            ["source_network"],
            registry=registry,
        )
        self.network_import_generated = Gauge(
            "wingman_network_import_generated_timestamp_seconds",
            "When the other network built the copy held, by its clock, Unix seconds; 0 for none.",
            ["source_network"],
            registry=registry,
        )
        for trigger in RolloutTrigger:
            self.rollout_runs.labels(trigger)
        for rollout_outcome in RolloutOutcome:
            self.rollout_merge_requests.labels(rollout_outcome)
        for keep_warm_outcome in KeepWarmOutcome:
            self.keep_warm_rounds.labels(keep_warm_outcome)

    def observe_http(self, *, method: str, route: str, status: int, seconds: float) -> None:
        """Record one served request. ``route`` must be a template, never a raw path."""
        label = method_label(method)
        self.http_requests.labels(label, route, status_class(status)).inc()
        self.http_request_duration.labels(label, route).observe(seconds)

    def observe_placement(self, decision: str) -> None:
        """Count one create's placement decision; anything but a ``PlacementDecision`` is other."""
        values = {d.value for d in PlacementDecision}
        self.placement_decisions.labels(decision if decision in values else OTHER).inc()

    def observe_dependency(
        self, dependency: Dependency, operation: StrEnum, outcome: Outcome, seconds: float
    ) -> None:
        """Record one call to an external system."""
        self.dependency_requests.labels(dependency, operation, outcome).inc()
        self.dependency_request_duration.labels(dependency, operation).observe(seconds)

    def observe_rollout_run(self, trigger: RolloutTrigger) -> None:
        """Record one flavor rollout run starting."""
        self.rollout_runs.labels(trigger).inc()

    def observe_rollout_merge_request(self, outcome: RolloutOutcome) -> None:
        """Record what a rollout did with one cluster's merge request."""
        self.rollout_merge_requests.labels(outcome).inc()

    def observe_network_import(
        self,
        network: str,
        *,
        ok: bool,
        clusters: int,
        last_success: dt.datetime | None,
        generated: dt.datetime | None,
    ) -> None:
        """Record another network's import (ADR-0081); ``network`` is one configured, so bounded."""
        self.network_import_ok.labels(network).set(1 if ok else 0)
        self.network_import_clusters.labels(network).set(clusters)
        self.network_import_last_success.labels(network).set(
            last_success.timestamp() if last_success else 0
        )
        self.network_import_generated.labels(network).set(generated.timestamp() if generated else 0)

    def observe_keep_warm(self, ok: bool) -> None:
        """Record one keep-warm round, and whether it succeeded."""
        self.keep_warm_rounds.labels(KeepWarmOutcome.OK if ok else KeepWarmOutcome.FAILED).inc()
