"""Live state of a hosted cluster, as its MCE hub reports it.

The hub API adapter returns these observations; the rules that turn
HyperShift conditions into problems are here, pure. They are the legacy
service's rules, unchanged: a HostedCluster is healthy when ``Available`` is
True and neither ``Degraded`` nor ``Progressing`` is; a NodePool when
``Ready`` is True and it is not updating.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Final

from wingman_day1.domain.selectors import LabelSelector

HOSTED_CLUSTER_MUST_BE_TRUE: Final = ("Available",)
HOSTED_CLUSTER_MUST_NOT_BE_TRUE: Final = ("Degraded", "Progressing")
NODE_POOL_MUST_BE_TRUE: Final = ("Ready",)
NODE_POOL_MUST_NOT_BE_TRUE: Final = ()
"""None: an update rolling through a NodePool is its normal work, shown as
``updating``, not a problem. Only a failed in-place update is a problem."""
UPDATE_CONDITIONS: Final = (
    ("UpdatingVersion", "version"),
    ("UpdatingConfig", "config"),
    ("UpdatingPlatformMachineTemplate", "machine_template"),
)
"""The NodePool conditions that say it is updating, and the ``kind`` each is."""
INPLACE_FAILED: Final = "InplaceUpgradeFailed"


@dataclass(frozen=True, slots=True)
class Condition:
    """One Kubernetes status condition."""

    type: str
    status: str
    reason: str = ""
    message: str = ""


@dataclass(frozen=True, slots=True)
class HostedClusterObservation:
    """A HostedCluster's status, as read from the hub."""

    name: str
    namespace: str
    phase: str | None
    version: str | None
    """The newest entry of ``status.version.history``."""
    conditions: tuple[Condition, ...] = ()
    agent_namespace: str | None = None
    """``spec.platform.agent.agentNamespace``: where its NodePools' Agents are."""


@dataclass(frozen=True, slots=True)
class Autoscaling:
    """A NodePool's ``spec.autoScaling``."""

    min: int
    max: int


@dataclass(frozen=True, slots=True)
class NodePoolObservation:
    """A NodePool's status, as read from the hub.

    HyperShift NodePools have no ``readyReplicas``: ``current_replicas`` is
    ``status.replicas`` and ``desired_replicas`` is ``spec.replicas`` (or the
    current count when it is unset, for live status).
    """

    name: str
    desired_replicas: int
    current_replicas: int
    conditions: tuple[Condition, ...] = ()
    replicas: int | None = None
    """``spec.replicas`` as written; ``None`` when the pool autoscales."""
    autoscaling: Autoscaling | None = None
    upgrade_type: str | None = None
    """``spec.management.upgradeType``: ``InPlace`` or ``Replace``."""
    version: str | None = None
    """``status.version``: the version it last finished updating to."""
    agent_selector: LabelSelector | None = None
    """``spec.platform.agent.agentLabelSelector``."""


def condition_problems(
    conditions: Iterable[Condition],
    *,
    must_be_true: Iterable[str],
    must_not_be_true: Iterable[str],
) -> list[str]:
    """Human-readable problems; empty when every rule holds."""
    by_type = {c.type: c for c in conditions}
    problems: list[str] = []
    for kind in must_be_true:
        condition = by_type.get(kind)
        if condition is None:
            problems.append(f"{kind}: condition not found")
        elif condition.status != "True":
            problems.append(
                f"{kind}={condition.status} reason={condition.reason} msg={condition.message}"
            )
    for kind in must_not_be_true:
        condition = by_type.get(kind)
        if condition is not None and condition.status == "True":
            problems.append(f"{kind}=True reason={condition.reason} msg={condition.message}")
    return problems


@dataclass(frozen=True, slots=True)
class NodePoolHealth:
    """One NodePool's replicas and problems."""

    name: str
    ready_replicas: int
    desired_replicas: int
    problems: tuple[str, ...]
    updating: str | None = None
    """``version``, ``config`` or ``machine_template`` while an update rolls through it."""


def pool_updating(conditions: Iterable[Condition]) -> str | None:
    """The kind of update rolling through a NodePool: its first updating condition not False.

    HyperShift 4.16 to 4.18 can write the literal status ``unknown`` while an
    in-place update starts, so anything but False counts.
    """
    by_type = {c.type: c for c in conditions}
    for kind_type, kind in UPDATE_CONDITIONS:
        found = by_type.get(kind_type)
        if found is not None and found.status != "False":
            return kind
    return None


def failed_update(conditions: Iterable[Condition]) -> list[str]:
    """A failed in-place update, as a problem: it is False with ``InplaceUpgradeFailed``."""
    return [
        f"{c.type}: {INPLACE_FAILED}: {c.message}".rstrip(": ")
        for c in conditions
        if c.type in dict(UPDATE_CONDITIONS) and c.reason == INPLACE_FAILED
    ]


@dataclass(frozen=True, slots=True)
class LiveStatus:
    """A cluster's live state, or why it could not be read (``error``)."""

    cluster_name: str
    """The cluster file stem, as the API names clusters."""
    hosted_cluster: str
    namespace: str
    hc_phase: str | None = None
    ocp_version: str | None = None
    hc_problems: tuple[str, ...] = ()
    node_pools: tuple[NodePoolHealth, ...] = field(default=())
    error: str | None = None


def live_status(
    cluster_name: str,
    hosted_cluster: HostedClusterObservation,
    node_pools: Iterable[NodePoolObservation],
    *,
    node_pool_error: str | None = None,
) -> LiveStatus:
    """Combine the observations into a status, applying the health rules."""
    problems = condition_problems(
        hosted_cluster.conditions,
        must_be_true=HOSTED_CLUSTER_MUST_BE_TRUE,
        must_not_be_true=HOSTED_CLUSTER_MUST_NOT_BE_TRUE,
    )
    if node_pool_error is not None:
        problems.append(f"NodePool fetch failed: {node_pool_error}")
    pools = tuple(
        NodePoolHealth(
            name=pool.name,
            ready_replicas=pool.current_replicas,
            desired_replicas=pool.desired_replicas,
            problems=tuple(
                condition_problems(
                    pool.conditions,
                    must_be_true=NODE_POOL_MUST_BE_TRUE,
                    must_not_be_true=NODE_POOL_MUST_NOT_BE_TRUE,
                )
                + failed_update(pool.conditions)
            ),
            updating=pool_updating(pool.conditions),
        )
        for pool in node_pools
    )
    return LiveStatus(
        cluster_name=cluster_name,
        hosted_cluster=hosted_cluster.name,
        namespace=hosted_cluster.namespace,
        hc_phase=hosted_cluster.phase,
        ocp_version=hosted_cluster.version,
        hc_problems=tuple(problems),
        node_pools=pools,
    )


class LivePhase(StrEnum):
    """A live status in one word: the web's status badge, and the export's ``status`` label."""

    READY = "ready"
    PROVISIONING = "provisioning"
    """No problem on the HostedCluster; a NodePool is short of nodes or has a problem."""
    ERROR = "error"
    """The HostedCluster has a problem."""
    UNKNOWN = "unknown"
    """No NodePool to judge by."""
    UNREAD = "unread"
    """The MCE could not be read (the web shows it as an error)."""


def live_phase(status: LiveStatus) -> LivePhase:
    """``status`` in one word, by the rule of the web's ``liveStatusToPhase``."""
    if status.error is not None:
        return LivePhase.UNREAD
    if status.hc_problems:
        return LivePhase.ERROR
    if not status.node_pools:
        return LivePhase.UNKNOWN
    ready = all(
        p.ready_replicas == p.desired_replicas and not p.problems for p in status.node_pools
    )
    return LivePhase.READY if ready else LivePhase.PROVISIONING


def reasons(status: LiveStatus) -> tuple[tuple[str, str], ...]:
    """``(NodePool, reason)`` of all that keeps it from ready, each once; ``""`` is the cluster.

    Every status but ``ready`` and ``unknown`` has at least one: a NodePool
    short of nodes says how many are ready, and what it is updating.
    """
    found = [("", status.error)] if status.error is not None else []
    found += [("", problem) for problem in status.hc_problems]
    for pool in status.node_pools:
        found += [(pool.name, problem) for problem in pool.problems]
        if pool.ready_replicas != pool.desired_replicas:
            short = f"{pool.ready_replicas} of {pool.desired_replicas} nodes ready"
            update = f", updating its {pool.updating}" if pool.updating else ""
            found.append((pool.name, short + update))
    return tuple(dict.fromkeys(found))
