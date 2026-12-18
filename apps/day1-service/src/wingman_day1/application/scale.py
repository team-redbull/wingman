"""Scaling a hosted cluster's NodePools through the platform's update-nodepool workflow (ADR-0062).

The workflow sets one NodePool's replicas, commits them to day1 ``main``,
syncs the cluster's Argo CD Application and checks the NodePool; a
scale-down's leaving servers are its NodePool's policy's. Wingman shows what
can be scaled (the cluster file's NodePools on ``main``), starts a run and
shows it. Day1 checks only what is its own: the cluster is in the day1 repo,
the NodePool is one entry of its file on ``main`` (a start Wingman cannot
map to one is refused here, never sent), and which servers leave is said
only on a scale-down: as many servers named as leave, or a policy for the
run, never both. No NodePool is a flavor's to hold: a flavor sets no
replicas (ADR-0062's 2026-12-03 amendment). Everything else (drift
between day1 and the MCE, which Machine a named server is, a run or an
upgrade already going) is the workflow's to judge, and its refusal is shown
in its words. Who asked is
logged; the orchestrator records nobody. Nothing is retried (ADR-0006).
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import dataclass

from wingman_core.domain.users import User
from wingman_day1.application.clusters import ClusterService
from wingman_day1.domain.cluster_file import load_values
from wingman_day1.domain.errors import (
    AmbiguousStartError,
    InvalidClusterFileError,
    InvalidInputError,
    ResourceNotFoundError,
)
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.scale import (
    FileNodePool,
    ScaleRequest,
    ScaleRun,
    file_nodepools,
    scale_workflow_id,
)
from wingman_day1.ports.workflows import ScaleWorkflow

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class ScaleOptions:
    """What Scale offers for one cluster, from its file on ``main``."""

    ref: ClusterRef
    flavor: str | None
    nodepools: tuple[FileNodePool, ...]


@dataclass(frozen=True, slots=True)
class ScaleTarget:
    """What the person asked: one NodePool, by name, its replicas, and which servers leave."""

    replicas: int
    nodepool: str
    server_names: tuple[str, ...] = ()
    """On a scale-down only, exactly as many as it removes; empty: a policy picks."""
    scale_down_policy: str | None = None
    """On a scale-down only, this run's policy ahead of the NodePool's own; never with names."""


class ScaleService:
    """The options, the start and the run of one cluster's NodePool scale."""

    def __init__(self, workflow: ScaleWorkflow, clusters: ClusterService) -> None:
        """Start and read runs through ``workflow``; the cluster file through ``clusters``."""
        self._workflow = workflow
        self._clusters = clusters

    async def options(self, ref: ClusterRef) -> ScaleOptions:
        """The file's NodePools, named by the chart's rule."""
        cluster = await self._clusters.get(ref)
        try:
            values = load_values(cluster.content)
        except InvalidClusterFileError as exc:
            raise InvalidInputError(
                f"cluster {ref.name!r} cannot be scaled: its file does not parse", exc.problems
            ) from exc
        pools = file_nodepools(values, cluster_name=cluster.hosted_cluster.cluster_name)
        return ScaleOptions(ref, cluster.provenance.spec_name, pools)

    async def start(self, ref: ClusterRef, target: ScaleTarget, *, user: User) -> ScaleRun:
        """Start one run for one NodePool of the file: the workflow commits. Never retried."""
        if target.replicas < 0:
            raise InvalidInputError("replicas cannot be negative", ["replicas must be 0 or more"])
        options = await self.options(ref)
        pool = _one_nodepool(options, target.nodepool)
        _refuse_named(pool, target)
        _refuse_policy(pool, target)
        before = sum(p.replicas or 0 for p in options.nodepools)
        await self._clusters.require_nodes(
            f"cluster {ref.name}",
            before=before,
            after=before - (pool.replicas or 0) + target.replicas,
        )
        request = ScaleRequest(
            mce_cluster=ref.mce,
            cluster=ref.name,
            replicas=target.replicas,
            nodepool=target.nodepool,
            server_names=target.server_names,
            scale_down_policy=target.scale_down_policy,
        )
        event = {
            "user": user.username,
            "cluster": ref.name,
            "site": ref.site,
            "mce": ref.mce,
            "replicas": str(target.replicas),
            "target": target.nodepool,
            "servers": ",".join(target.server_names) or "-",
            "policy": target.scale_down_policy or "-",
        }
        try:
            run = await self._workflow.start(request)
        except AmbiguousStartError:
            _log(logging.WARNING, "scale start unconfirmed", "scale_start_unconfirmed", event)
            raise
        _log(logging.INFO, "scale started", "scale_started", {**event, "run": run.workflow_id})
        return run

    async def run(self, ref: ClusterRef) -> ScaleRun:
        """The cluster's newest run; ``ResourceNotFoundError`` when it never had one."""
        await self._clusters.hosted_cluster(ref)
        run = await self._workflow.run(scale_workflow_id(ref.name))
        if run is None:
            raise ResourceNotFoundError(f"cluster {ref.name!r} has no scale run")
        return run


def _one_nodepool(options: ScaleOptions, nodepool: str) -> FileNodePool:
    """The one ``nodepool[]`` entry of the file on ``main`` that renders ``nodepool``.

    update-nodepool sets one NodePool, which must be in day1 under that name;
    a name no entry renders, or two do, is refused here and never sent.
    """
    found = [p for p in options.nodepools if p.name == nodepool]
    if len(found) == 1:
        return found[0]
    if found:
        entries = " and ".join(f"nodepool[{p.index}]" for p in found)
        raise InvalidInputError(
            f"NodePool {nodepool} cannot be scaled",
            [f"{entries} both render NodePool {nodepool}: give each its own name in the day1 file"],
        )
    names = ", ".join(p.name for p in options.nodepools if p.name) or "none"
    raise InvalidInputError(
        f"cluster {options.ref.name!r} has no NodePool {nodepool}",
        [
            f"nodepool: no entry of the day1 file on main renders NodePool {nodepool}; "
            f"its NodePools are {names}"
        ],
    )


def _refuse_named(pool: FileNodePool, target: ScaleTarget) -> None:
    """Servers are named on a scale-down only, exactly as many as leave (update-nodepool's rule).

    Checked against the file's replicas on ``main``, which the workflow needs
    the MCE to agree with; which Machine each server is stays the workflow's.
    """
    named = len(target.server_names)
    if not named:
        return
    move = f"{pool.label} goes from {_shown(pool.replicas)} to {target.replicas}"
    if pool.replicas is None or target.replicas >= pool.replicas:
        raise InvalidInputError(
            f"NodePool {pool.label} is not scaled down",
            [f"server_names: servers are named only on a scale-down; {move}"],
        )
    leaving = pool.replicas - target.replicas
    if named != leaving:
        raise InvalidInputError(
            f"name {leaving} server(s), or none",
            [
                f"server_names: {move}, so {leaving} server(s) leave and {named} are named; "
                "name exactly the servers that leave, or none to let its policy pick"
            ],
        )


def _refuse_policy(pool: FileNodePool, target: ScaleTarget) -> None:
    """A run's own policy is sent on a scale-down only (``ScaleIn`` refuses it beside names).

    The workflow would ignore it on a scale-up or no change; Wingman's starts
    send nothing a run ignores.
    """
    if target.scale_down_policy is None:
        return
    if pool.replicas is None or target.replicas >= pool.replicas:
        move = f"{pool.label} goes from {_shown(pool.replicas)} to {target.replicas}"
        raise InvalidInputError(
            f"NodePool {pool.label} is not scaled down",
            [f"scale_down_policy: a policy is chosen only for a scale-down; {move}"],
        )


def _shown(replicas: int | None) -> str:
    return "replicas that are not a number" if replicas is None else str(replicas)


def _log(level: int, message: str, name: str, event: Mapping[str, str]) -> None:
    fields = " ".join(f"{key}={value}" for key, value in event.items())
    logger.log(level, "%s: %s", message, fields, extra={"event": name, **event})
