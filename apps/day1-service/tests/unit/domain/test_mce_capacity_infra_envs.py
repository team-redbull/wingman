"""Server pools of nodepools drawing from several InfraEnvs (ADR-0064): all on the MCE."""

from __future__ import annotations

from dataclasses import replace

from wingman_day1.domain.machines import BMH_LABEL, INFRA_ENV_LABEL, AgentObservation
from wingman_day1.domain.mce_capacity import (
    PoolSupply,
    Supply,
    infra_envs_in,
    pool_supply,
    server_pool,
    summed_needs,
)
from wingman_day1.domain.servers import ServerRow
from wingman_day1.domain.status import Condition

MCE = "ocp4-prod-mce-site1-a"
A, B, C = "infraenv-a", "infraenv-b", "infraenv-c"
FREE = (
    Condition("Bound", "False", "Unbound"),
    Condition("Connected", "True"),
    Condition("Validated", "True"),
)


def agents(infra_env: str, count: int, *, prefix: str = "") -> list[AgentObservation]:
    """``count`` free Agents in ``infra_env``, each with its server in server-scan."""
    return [
        AgentObservation(
            name=f"agent-{prefix}{infra_env}-{i}",
            labels={INFRA_ENV_LABEL: infra_env, BMH_LABEL: f"{prefix}{infra_env}-{i}"},
            approved=True,
            conditions=FREE,
        )
        for i in range(count)
    ]


def rows(found: list[AgentObservation], **changes: object) -> list[ServerRow]:
    base = ServerRow(id="", name="", state="INSTALLED_TO_INVENTORY", health="HEALTHY", mce=MCE)
    return [replace(base, id=f"srv_{a.name}", name=a.labels[BMH_LABEL], **changes) for a in found]


def test_a_node_type_of_several_infraenvs_is_sorted_and_read_back() -> None:
    assert server_pool([B, A, B]) == f"{A} + {B}"
    assert infra_envs_in(f"{A} + {B}") == (A, B)
    assert server_pool([A]) == A


def test_needs_of_the_same_infraenvs_are_summed_whatever_their_order() -> None:
    assert summed_needs([(f"{B} + {A}", 2), (f"{A} + {B}", 1), (A, 1)]) == (
        (A, 1),
        (f"{A} + {B}", 3),
    )


def test_a_multi_infraenv_pool_shows_the_spares_of_all_its_infraenvs() -> None:
    found = agents(A, 2) + agents(B, 1)
    (supply,) = pool_supply([(f"{A} + {B}", 3)], found, rows(found), infra_envs=[A, B])
    assert supply == PoolSupply(f"{A} + {B}", 3, free_agents=3, healthy=3)
    assert supply.status is Supply.PRESENT
    assert supply.infra_envs == (A, B)
    assert supply.detail == f"{A} + {B}: 3 nodes; 3 healthy available servers here"


def test_a_multi_infraenv_pool_needs_every_infraenv_on_the_mce() -> None:
    (supply,) = pool_supply([(f"{A} + {B} + {C}", 2)], [], [], infra_envs=[B])
    assert supply.missing == (A, C)
    assert supply.status is Supply.MISSING
    assert supply.detail.endswith(f"this MCE has no InfraEnv {A} or {C}")


def test_pools_that_share_an_infraenv_are_each_their_own_row() -> None:
    found = agents(A, 3)
    pools = pool_supply([(A, 2), (f"{A} + {B}", 2)], found, rows(found), infra_envs=[A, B])
    assert [(p.infra_env, p.needed, p.free_agents) for p in pools] == [
        (A, 2, 3),
        (f"{A} + {B}", 2, 3),
    ]
    assert all(p.status is Supply.PRESENT for p in pools), "spares never decide the check"


def test_without_server_scan_the_free_agents_of_all_infraenvs_are_spares() -> None:
    found = agents(A, 1) + agents(B, 1)
    (supply,) = pool_supply([(f"{A} + {B}", 2)], found, None, infra_envs=[A, B], server_scan=False)
    assert supply == PoolSupply(f"{A} + {B}", 2, 2, None, health_checked=False)
    assert supply.status is Supply.PRESENT
