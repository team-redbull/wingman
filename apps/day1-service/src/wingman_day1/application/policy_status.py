"""What each policy finds today: who is over a limit, who is still on a replacement's ``from``.

No list of who is over is kept anywhere (ADR-0076): Wingman measures it on
every read, from the reads every page already shares, the day1 repo's
cluster files (``cluster-nodes``), server-scan's rows (``mce-servers``) and
the flavors (a replacement's ``from`` still listed). server-scan not
answering leaves the ``mce-servers`` limits unmeasured, with the reason,
never measured as zero.
"""

from __future__ import annotations

import datetime as dt
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from wingman_day1.application.clusters import ClusterFile
from wingman_day1.application.policy_catalog import PolicyEntry
from wingman_day1.application.specs import SpecEntry
from wingman_day1.domain.cluster_file import NodePoolValues
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.nodepool_names import rendered_name
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.domain.policies import Measure, Policy, Replace, catalog_problems
from wingman_day1.domain.policy_effects import flavor_uses, input_uses, nodes_of, swaps
from wingman_day1.domain.servers import ServerRow


@dataclass(frozen=True, slots=True)
class Counted:
    """A cluster or an MCE over a limit, and its count."""

    name: str
    site: str
    mce: str
    """The cluster's MCE; for an MCE, its own name."""
    count: int


@dataclass(frozen=True, slots=True)
class OnFrom:
    """A cluster whose NodePools still list a replacement's ``from``."""

    ref: ClusterRef
    nodepools: tuple[str, ...]
    """The NodePools the swap would change, by the names the chart renders."""
    flavor: str | None
    """The flavor it follows: its swap comes through the flavor's next version (ADR-0075)."""


@dataclass(frozen=True, slots=True)
class Fleet:
    """One read of everything the policies measure."""

    clusters: Sequence[ClusterFile]
    catalog: MachineConfigCatalog
    specs: Sequence[SpecEntry]
    defaults: Sequence[object]
    """The configs ``nodepool-defaults.yaml`` gives a new nodepool."""
    mce_servers: Mapping[tuple[str, str], int] | None
    """Servers server-scan registers to each ``(site, MCE)``; ``None`` when not read."""
    servers_unread: str | None = None
    """Why ``mce_servers`` is ``None``."""
    today: dt.date = dt.date.min


@dataclass(frozen=True, slots=True)
class PolicyStatus:
    """A policy and what it finds today."""

    entry: PolicyEntry
    measured: int = 0
    """How many clusters or MCEs a limit measured."""
    over: tuple[Counted, ...] = ()
    on_from: tuple[OnFrom, ...] = ()
    flavors: tuple[str, ...] = ()
    """Flavors whose nodepools still list ``from``: their next version swaps it."""
    defaults: bool = False
    """``nodepool-defaults.yaml`` still lists ``from`` (the web offers ``to`` instead)."""
    unmeasured: str | None = None
    """Why a limit could not be measured (server-scan not answering)."""
    problems: tuple[str, ...] = ()
    """What ``mc-files/`` says against it: a ``to`` gone, a hardware type unknown."""
    overdue: bool = False


def server_counts(
    rows: Sequence[ServerRow], mces: Sequence[tuple[str, str]]
) -> dict[tuple[str, str], int]:
    """Each day1 MCE's servers in server-scan's rows (its ``mce``), zero for one with none."""
    counted = Counter(row.mce for row in rows)
    return {(site, mce): counted.get(mce, 0) for site, mce in mces}


def status_of(entry: PolicyEntry, fleet: Fleet) -> PolicyStatus:
    """What ``entry``'s policy finds in ``fleet``; a broken file finds nothing."""
    policy = entry.policy
    if policy is None:
        return PolicyStatus(entry)
    problems = tuple(catalog_problems(policy, fleet.catalog))
    limit, replace = policy.spec.limit, policy.spec.replace
    if limit is not None:
        return _limit_status(entry, policy, fleet, problems)
    if replace is None:  # never: a policy is a limit or a replacement
        return PolicyStatus(entry, problems=problems)
    return PolicyStatus(
        entry,
        on_from=tuple(on_from(replace, fleet.clusters, fleet.catalog)),
        flavors=tuple(
            s.name for s in fleet.specs if s.spec and flavor_uses(replace, s.spec.spec.day1.values)
        ),
        defaults=input_uses(replace, fleet.defaults),
        problems=problems,
        overdue=replace.overdue(fleet.today),
    )


def _limit_status(
    entry: PolicyEntry, policy: Policy, fleet: Fleet, problems: tuple[str, ...]
) -> PolicyStatus:
    limit = policy.spec.limit
    if limit is None:
        return PolicyStatus(entry, problems=problems)
    if limit.measure is Measure.CLUSTER_NODES:
        counts = [
            Counted(f.ref.name, f.ref.site, f.ref.mce, nodes_of(f.values))
            for f in fleet.clusters
            if f.values is not None
        ]
    elif fleet.mce_servers is None:
        return PolicyStatus(entry, unmeasured=fleet.servers_unread, problems=problems)
    else:
        counts = [Counted(mce, site, mce, n) for (site, mce), n in fleet.mce_servers.items()]
    over = sorted((c for c in counts if c.count > limit.maximum), key=lambda c: -c.count)
    return PolicyStatus(entry, measured=len(counts), over=tuple(over), problems=problems)


def on_from(
    replace: Replace, clusters: Sequence[ClusterFile], catalog: MachineConfigCatalog
) -> list[OnFrom]:
    """Every cluster with a NodePool ``replace`` would change, with those NodePools."""
    found: list[OnFrom] = []
    for file in clusters:
        if file.values is None:
            continue
        name = file.hosted_cluster.cluster_name
        changed = swaps(replace, file.values, cluster_name=name, catalog=catalog)
        if changed:
            pools = file.values.nodepools
            found.append(
                OnFrom(
                    file.ref,
                    tuple(_pool_name(pools[s.index], s.index, name) for s in changed),
                    file.provenance.spec_name,
                )
            )
    return found


def _pool_name(pool: NodePoolValues, index: int, cluster_name: str) -> str:
    """The NodePool the chart renders for a file entry, else its position."""
    entry = {"name": pool.name, "infraEnvName": pool.infra_env_name}
    return rendered_name(entry, cluster_name=cluster_name) or f"nodepool[{index}]"
