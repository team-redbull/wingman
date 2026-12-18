"""What a policy does to a cluster or an MCE (ADR-0076): the measures, growth, the swaps.

**A limit blocks growth and keeps what is over.** A change is refused when
it takes the count over the maximum *and* above what it was
(:func:`growth_refusals`): a cluster already over may shrink, or take any
change that does not grow it. A new cluster has nothing before, so it is
refused whenever it starts over.

**A replacement swaps names in a NodePool's ``configs``.** A machine config's
``from`` becomes its ``to``; a network config is matched by the hardware
type the day1 CI renders it from (ADR-0027: the longest ``-<hw>`` suffix
with a template, plain ``nm-conf`` for the generic one) and becomes the
cluster's own ``nm-conf-<clusterName>-<to>`` (plain ``nm-conf`` for
``generic``). A target the NodePool already lists is not added twice. A
flavor's inputs (``{name: nm-conf, hardware: <hw>}``) are matched by their
hardware.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import cast

from wingman_day1.domain.cluster_file import (
    ClusterValues,
    NodePoolValues,
    load_values,
    read_values,
)
from wingman_day1.domain.errors import InvalidClusterFileError
from wingman_day1.domain.machine_configs import (
    NETWORK_CONFIG,
    MachineConfigCatalog,
    network_config_name,
)
from wingman_day1.domain.policies import Measure, Policy, Replace

_NETWORK_PREFIX = f"{NETWORK_CONFIG}-"


# ── Limits ───────────────────────────────────────────────────────────────────


def nodes_of(values: ClusterValues) -> int:
    """``cluster-nodes``: every NodePool's ``replicas``, summed, as the chart renders them.

    A NodePool without a whole number of replicas is the chart's default, 1.
    """
    return sum(1 if pool.replicas is None else pool.replicas for pool in values.nodepools)


def nodes_in(content: str) -> int:
    """``cluster-nodes`` of a cluster file's text; 0 when it does not parse (refused elsewhere)."""
    try:
        return nodes_of(read_values(load_values(content)))
    except InvalidClusterFileError:
        return 0


def limits_of(policies: Iterable[Policy], measure: Measure) -> list[Policy]:
    """The limit policies on ``measure``, by name."""
    found = [p for p in policies if p.spec.limit is not None and p.spec.limit.measure is measure]
    return sorted(found, key=lambda p: p.name)


def growth_refusals(
    policies: Iterable[Policy], measure: Measure, *, before: int | None, after: int, subject: str
) -> list[str]:
    """Why a change from ``before`` to ``after`` breaks a limit on ``measure``; one line each.

    ``before`` is ``None`` for something new. Over the maximum and above
    ``before`` is refused; anything else is kept.
    """
    lines: list[str] = []
    for policy in limits_of(policies, measure):
        maximum = cast("int", policy.spec.limit and policy.spec.limit.maximum)
        if after <= maximum or (before is not None and after <= before):
            continue
        had = f" (it has {before})" if before is not None else ""
        lines.append(
            f"policy {policy.name}: {subject} would have {after} {measure.unit}{had}, "
            f"over the maximum of {maximum}"
        )
    return lines


# ── Replacements ─────────────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class Swap:
    """One NodePool's ``configs`` before and after a replacement."""

    index: int
    """Its position in the file's ``nodepool`` list."""
    before: tuple[str, ...]
    after: tuple[str, ...]

    @property
    def replaced(self) -> tuple[str, ...]:
        """The names it drops."""
        return tuple(name for name in self.before if name not in self.after)


def _hardware(name: str, catalog: MachineConfigCatalog, candidates: Sequence[str]) -> str | None:
    """The hardware type the CI renders ``name`` from; by suffix when its template is gone."""
    template = catalog.template_for(name)
    if template is not None:
        return template.name
    if not name.startswith(_NETWORK_PREFIX):
        return None
    suffixes = sorted(candidates, key=lambda h: (-len(h), h))
    return next((h for h in suffixes if name.endswith(f"-{h}")), None)


def _target(
    replace: Replace, name: str, *, cluster_name: str, catalog: MachineConfigCatalog
) -> str | None:
    """What ``name`` becomes under ``replace``; ``None`` when it is not one ``replace`` names."""
    swap, network = replace.machine_config, replace.network_config
    if swap is not None:
        return swap.to if name == swap.from_ else None
    if network is None:
        return None
    if _hardware(name, catalog, network.from_hardware) not in network.from_hardware:
        return None
    return network_config_name(cluster_name, network.to_hardware)


def swapped(
    replace: Replace,
    configs: Sequence[str],
    *,
    cluster_name: str,
    catalog: MachineConfigCatalog,
) -> tuple[str, ...] | None:
    """``configs`` with ``replace`` done; ``None`` when it names none of them."""
    out: list[str] = []
    matched = False
    for name in configs:
        target = _target(replace, name, cluster_name=cluster_name, catalog=catalog)
        if target is None:
            out.append(name)
            continue
        matched = True
        if target not in out and target not in configs:
            out.append(target)
    return tuple(out) if matched else None


def swaps(
    replace: Replace,
    values: ClusterValues,
    *,
    cluster_name: str,
    catalog: MachineConfigCatalog,
    only: Iterable[int] | None = None,
) -> list[Swap]:
    """Each NodePool ``replace`` would change (those in ``only`` when given), in file order."""
    wanted = None if only is None else set(only)
    found: list[Swap] = []
    for index, pool in enumerate(values.nodepools):
        if wanted is not None and index not in wanted:
            continue
        after = swapped(replace, pool.configs, cluster_name=cluster_name, catalog=catalog)
        if after is not None:
            found.append(Swap(index, pool.configs, after))
    return found


def changed_pools(before: ClusterValues | None, after: ClusterValues) -> set[int]:
    """The NodePools of ``after`` whose configs or tuning the edit changes, or that it adds.

    A NodePool is matched by its name and InfraEnv (the n-th of a pair with
    the n-th); ``before`` ``None`` (a new file) changes every one. A change
    of replicas, owners or labels alone changes none.
    """
    if before is None:
        return set(range(len(after.nodepools)))
    old = dict(zip(_identities(before.nodepools), before.nodepools, strict=True))
    return {
        index
        for index, (key, pool) in enumerate(
            zip(_identities(after.nodepools), after.nodepools, strict=True)
        )
        if key not in old or _settings(old[key]) != _settings(pool)
    }


def _identities(pools: Sequence[NodePoolValues]) -> list[tuple[str, str, int]]:
    """Each NodePool's name and InfraEnv, and how many before it share both."""
    seen: Counter[tuple[str, str]] = Counter()
    keys: list[tuple[str, str, int]] = []
    for pool in pools:
        pair = (pool.name or "", pool.infra_env_name or "")
        keys.append((*pair, seen[pair]))
        seen[pair] += 1
    return keys


def _settings(pool: NodePoolValues) -> tuple[object, ...]:
    """What rolls its nodes: its configs (as a multiset) and its tuning."""
    return (tuple(sorted(pool.configs)), repr(pool.tuning_config))


def input_uses(replace: Replace, entries: Sequence[object]) -> bool:
    """Whether a flavor's or the defaults' ``configs`` inputs name what ``replace`` replaces.

    ``{name: <config>}``, or ``{name: nm-conf, hardware: <hw>}`` for the network config.
    """
    swap, network = replace.machine_config, replace.network_config
    for raw in entries:
        if not isinstance(raw, Mapping):
            continue
        entry = cast("Mapping[str, object]", raw)
        name, hardware = entry.get("name"), entry.get("hardware")
        if swap is not None and name == swap.from_:
            return True
        if network is not None and name == NETWORK_CONFIG and hardware in network.from_hardware:
            return True
    return False


def flavor_uses(replace: Replace, values: Mapping[str, object]) -> bool:
    """Whether a flavor's values list what ``replace`` replaces in any nodepool."""
    pools = values.get("nodepools")
    if not isinstance(pools, list):
        return False
    for raw in cast("list[object]", pools):
        configs = (
            cast("Mapping[str, object]", raw).get("configs") if isinstance(raw, Mapping) else None
        )
        if isinstance(configs, list) and input_uses(replace, cast("list[object]", configs)):
            return True
    return False
