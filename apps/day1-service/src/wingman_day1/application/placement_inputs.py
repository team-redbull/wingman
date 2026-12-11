"""Placement's inputs read from text: the needs, the owner, a new file's lines (ADR-0050).

The needs come from the form (each nodepool's InfraEnvs and replicas), else
from the flavor's presets, and at create from the rendered file; a nodepool
that draws from several InfraEnvs needs ``a + b`` (ADR-0064). The owner is
the cluster's mador (ADR-0028).
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

from wingman_core.domain.git import FileDiff
from wingman_day1.domain.cluster_file import load_values, read_values
from wingman_day1.domain.errors import InvalidClusterFileError
from wingman_day1.domain.mce_capacity import infra_envs_in, server_pool
from wingman_day1.domain.names import dns_label_problems
from wingman_day1.domain.nodepool_infra_envs import INPUT, names_in
from wingman_day1.domain.owners import MAX_OWNER_DIGITS

MAX_REPLICAS: Final = 1000
"""The most replicas one need may ask for; more is a typing slip, not a cluster."""
TEMPLATE_REPLICAS: Final = 2
"""What the cluster template writes for a nodepool without replicas (``| default(2)``)."""

Need = tuple[str, int]


def added_text(diff: FileDiff) -> str:
    """A new file's text from its unified diff: every added line, without its ``+``."""
    lines = [
        line[1:]
        for line in diff.diff.splitlines()
        if line.startswith("+") and not line.startswith("+++")
    ]
    return "\n".join(lines) + "\n"


def mador_of(content: str) -> str | None:
    """A cluster file's ``owner.mador``, as text; ``None`` when absent or unreadable."""
    try:
        owner = read_values(load_values(content)).owner
    except InvalidClusterFileError:
        return None
    mador = owner.get("mador") if owner else None
    if mador is None:
        return None
    return str(mador).strip() or None


def need_problems(needs: Sequence[Need]) -> list[str]:
    """Why a need is not a server pool (DNS labels) with 1 to ``MAX_REPLICAS`` replicas."""
    problems: list[str] = []
    for infra_env, replicas in needs:
        for name in infra_envs_in(infra_env):
            problems += [f"need: {p}" for p in dns_label_problems(name, what="InfraEnv")]
        if not 1 <= replicas <= MAX_REPLICAS:
            problems.append(
                f"need: {infra_env} asks for {replicas} replicas; give 1 to {MAX_REPLICAS}"
            )
    return problems


def file_needs(content: str) -> list[Need]:
    """A cluster file's needs: each ``nodepool[]`` entry's InfraEnvs and ``replicas``."""
    try:
        pools = read_values(load_values(content)).nodepools
    except InvalidClusterFileError:
        return []
    return [
        (server_pool(pool.infra_envs), pool.replicas)
        for pool in pools
        if pool.infra_env_name and pool.replicas is not None
    ]


def preset_needs(nodepools: object) -> list[Need]:
    """A flavor's needs: its preset nodepools that name an InfraEnv, at their starting replicas.

    A flavor sets no replicas (ADR-0040's 2026-12-03 amendment): an older
    flavor's preset replicas are only where the create form starts, else the
    template's.
    """
    if not isinstance(nodepools, list):
        return []
    needs: list[Need] = []
    for pool in nodepools:
        infra_env = pool.get("infra_env") if isinstance(pool, dict) else None
        if not isinstance(infra_env, str) or not infra_env.strip():
            continue
        replicas = pool.get("replicas")
        if isinstance(replicas, bool) or not isinstance(replicas, int) or replicas < 1:
            replicas = TEMPLATE_REPLICAS
        more = names_in(pool.get(INPUT)) or []
        needs.append((server_pool([infra_env.strip(), *(m.strip() for m in more)]), replicas))
    return needs


def owner_problems_of(owner: str | None) -> list[str]:
    """Why ``owner`` is not a mador number (ADR-0028); empty when it is, or is absent."""
    if owner is None or (owner.isascii() and owner.isdigit() and len(owner) <= MAX_OWNER_DIGITS):
        return []
    return [f"owner: must be a mador number of 1 to {MAX_OWNER_DIGITS} digits (got {owner!r})"]
