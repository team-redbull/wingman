"""Who may draw from an unzoned InfraEnv (ADR-0072's 2026-12-17 amendment).

An unzoned InfraEnv (``c300-mtl``, workflows 037e7a8) is for servers that can't
be zoned. The user (2026-12-17): a customer's node type always has its zones
(``c300-mtl-az1``, ...), and where the MCE also has the unzoned ``c300-mtl`` it
is one more row of the node type, a NodePool when it gets nodes
(``zone_inputs``). A KV cluster may draw from an unzoned bare-metal one as its
own NodePool ("not KVClusters, we will have it", being confirmed). Both are
:data:`TAKES_UNZONED`, the one place to change: a kind left out of it is refused
a new NodePool on an unzoned InfraEnv. No cluster draws from an unzoned
KubeVirt InfraEnv (``c300-kv32``): create-vm makes no VM for it
(``node_types.kubevirt_zone_problem``).

Checked where a NodePool is added: a create's nodepools (:func:`input_problems`)
and an edit's new entries (:func:`edit_problems`), and a flavor's preset
InfraEnvs, always a customer's (:func:`flavor_problems`). A NodePool a file
already has is never checked.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Final, cast

from wingman_core.domain.cluster_kinds import HostedClusterKind
from wingman_day1.domain.node_types import is_unzoned, kubevirt_zone_problem
from wingman_day1.domain.nodepool_names import entry_key, infra_env_of

TAKES_UNZONED: Final = frozenset({HostedClusterKind.TENANT, HostedClusterKind.KV})
"""The clusters whose NodePools may draw from an unzoned bare-metal InfraEnv: both, today."""
INFRA_ENV: Final = "infra_env"


def pool_problem(infra_env: str, kind: HostedClusterKind) -> str | None:
    """Why a ``kind`` cluster's new NodePool may not draw from ``infra_env``; else ``None``."""
    if why := kubevirt_zone_problem(infra_env):
        return why
    if kind in TAKES_UNZONED or not is_unzoned(infra_env):
        return None
    return f"InfraEnv {infra_env} has no zone, and a {kind.value} cluster draws from none"


def _pools(values: Mapping[str, object], key: str) -> list[tuple[int, Mapping[str, object]]]:
    raw = values.get(key)
    items = cast("Sequence[object]", raw) if isinstance(raw, (list, tuple)) else []
    return [
        (i, cast("Mapping[str, object]", p)) for i, p in enumerate(items) if isinstance(p, Mapping)
    ]


def _named(pool: Mapping[str, object], where: str) -> list[tuple[str, object]]:
    """A create's nodepool's InfraEnvs, each with where it is: its own, and each zone's."""
    found: list[tuple[str, object]] = [(f"{where}.{INFRA_ENV}", pool.get(INFRA_ENV))]
    zones = pool.get("zones")
    items = cast("Sequence[object]", zones) if isinstance(zones, (list, tuple)) else []
    for i, zone in enumerate(items):
        if isinstance(zone, Mapping):
            entry = cast("Mapping[str, object]", zone)
            found.append((f"{where}.zones[{i}].{INFRA_ENV}", entry.get(INFRA_ENV)))
    return found


def input_problems(inputs: Mapping[str, object], kind: HostedClusterKind) -> list[str]:
    """A create's nodepools that draw from an InfraEnv a ``kind`` cluster may not."""
    return [
        f"{at}: {why}"
        for index, pool in _pools(inputs, "nodepools")
        for at, infra_env in _named(pool, f"nodepools[{index}]")
        if isinstance(infra_env, str) and (why := pool_problem(infra_env, kind))
    ]


def edit_problems(
    old: Mapping[str, object],
    new: Mapping[str, object],
    *,
    kind: HostedClusterKind,
    cluster_name: str | None = None,
) -> list[str]:
    """The NodePools an edit adds that draw from an InfraEnv a ``kind`` cluster may not.

    An entry whose NodePool the file had (``nodepool_names.entry_key``) is never checked.
    """
    before = {entry_key(i, e, cluster_name) for i, e in _pools(old, "nodepool")}
    problems: list[str] = []
    for index, entry in _pools(new, "nodepool"):
        infra_env = infra_env_of(entry)
        if infra_env is None or entry_key(index, entry, cluster_name) in before:
            continue
        if why := pool_problem(infra_env, kind):
            problems.append(f"nodepool[{index}].infraEnvName: a new NodePool may not use it: {why}")
    return problems


def flavor_problems(values: Mapping[str, object]) -> list[str]:
    """A flavor's preset InfraEnvs a customer cluster may not draw from."""
    return input_problems(values, HostedClusterKind.TENANT)
