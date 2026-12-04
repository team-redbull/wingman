"""herzi's used Agents: the keys, which Agents are used, placement's count, unguarded nodepools."""

from __future__ import annotations

from dataclasses import replace

from wingman_day1.domain.cluster_file import WorkflowKeys
from wingman_day1.domain.machines import (
    AGENT_MACHINE_REF_LABEL,
    BMH_LABEL,
    INFRA_ENV_LABEL,
    AgentObservation,
)
from wingman_day1.domain.mce_capacity import PoolSupply, Supply, pool_supply
from wingman_day1.domain.servers import ServerRow
from wingman_day1.domain.status import Condition
from wingman_day1.domain.used_agents import (
    HERZI_LABEL,
    Unguarded,
    retiring,
    unguarded,
    used_label,
    used_labels,
)

DELL = "dell-r660"
MCE = "ocp4-prod-mce-site1-a"
FREE = (
    Condition("Bound", "False", "Unbound"),
    Condition("Connected", "True"),
    Condition("Validated", "True"),
)


def agent(name: str, *, used: str | None = None, bound: bool = False) -> AgentObservation:
    labels = {INFRA_ENV_LABEL: DELL, BMH_LABEL: name}
    if used is not None:
        labels[used] = "true"
    if bound:
        labels[AGENT_MACHINE_REF_LABEL] = f"am-{name}"
    return AgentObservation(name=f"agent-{name}", labels=labels, approved=True, conditions=FREE)


def row(name: str) -> ServerRow:
    return ServerRow(id=f"srv_{name}", name=name, state="INSTALLED_TO_INVENTORY", health="HEALTHY")


# ── The keys, from one place ─────────────────────────────────────────────────


def test_the_keys_are_the_excluded_labels_else_herzis() -> None:
    assert used_labels(()) == (HERZI_LABEL,) == ("redbull.io/claimed",)
    assert used_labels(("example.com/used", "example.com/old")) == (
        "example.com/used",
        "example.com/old",
    )
    assert WorkflowKeys().used_agent_labels == (HERZI_LABEL,)
    assert WorkflowKeys(excluded_agent_labels=("example.com/used",)).used_agent_labels == (
        "example.com/used",
    )


def test_an_agent_is_used_by_the_keys_presence_whatever_its_value() -> None:
    marked = replace(agent("s1"), labels={**agent("s1").labels, HERZI_LABEL: ""})
    assert used_label(marked, (HERZI_LABEL,)) == HERZI_LABEL
    assert used_label(agent("s2"), (HERZI_LABEL,)) is None
    assert used_label(agent("s3", used="example.com/used"), (HERZI_LABEL,)) is None


def test_retiring_is_used_and_bound_to_nothing() -> None:
    keys = (HERZI_LABEL,)
    assert retiring(agent("s1", used=HERZI_LABEL), keys)
    assert not retiring(agent("s2", used=HERZI_LABEL, bound=True), keys), "herzi labels on bind"
    assert not retiring(agent("s3"), keys)


# ── Placement: a used Agent is no spare ────────────────────────────────────


def test_placement_leaves_used_free_agents_out_of_the_spares_and_counts_them_apart() -> None:
    agents = [
        agent("s1"),
        agent("s2", used=HERZI_LABEL),
        agent("s3", used=HERZI_LABEL),
        agent("s4", used=HERZI_LABEL, bound=True),
    ]
    rows = [row("s1"), row("s2"), row("s3"), row("s4")]
    (dell,) = pool_supply([(DELL, 2)], agents, rows, infra_envs=[DELL], used_labels=(HERZI_LABEL,))
    assert dell == PoolSupply(DELL, 2, free_agents=1, healthy=1, used=2)
    assert dell.status is Supply.PRESENT, "spares never decide the check"
    assert dell.detail == (
        "dell-r660: 2 nodes; 1 healthy available server here; 2 used, left out (herzi removes them)"
    )


def test_without_used_labels_every_free_agent_counts_as_before() -> None:
    agents = [agent("s1"), agent("s2", used=HERZI_LABEL)]
    (dell,) = pool_supply([(DELL, 2)], agents, [row("s1"), row("s2")], infra_envs=[DELL])
    assert (dell.free_agents, dell.healthy, dell.used, dell.status) == (2, 2, 0, Supply.PRESENT)


def test_the_used_count_is_said_without_server_scan_too() -> None:
    agents = [agent("s1"), agent("s2", used=HERZI_LABEL)]
    (dell,) = pool_supply(
        [(DELL, 1)], agents, None, infra_envs=[DELL], server_scan=False, used_labels=(HERZI_LABEL,)
    )
    assert dell == PoolSupply(DELL, 1, 1, None, health_checked=False, used=1)
    assert dell.detail.endswith("; 1 used, left out (herzi removes it)")


def test_another_key_marks_used_agents_when_the_deployment_names_it() -> None:
    agents = [agent("s1", used=HERZI_LABEL), agent("s2", used="example.com/used")]
    (dell,) = pool_supply(
        [(DELL, 1)], agents, None, infra_envs=[DELL], used_labels=("example.com/used",)
    )
    assert (dell.free_agents, dell.used) == (1, 1), "the setting is the one source of the keys"


# ── Agent nodepools that do not exclude the keys ─────────────────────────────


def test_unguarded_lists_each_agent_nodepool_that_lacks_a_key() -> None:
    values = {
        "nodepool": [
            {"infraEnvName": DELL, "excludeAgentLabels": [HERZI_LABEL]},
            {"name": "workers-hp", "infraEnvName": "hp", "upgradeType": "Replace"},
            {"infraEnvName": "g12", "excludeAgentLabels": ["example.com/other"]},
            {"infraEnvName": "r650", "excludeAgentLabels": ["example.com/other", HERZI_LABEL]},
        ]
    }
    found = unguarded(values, (HERZI_LABEL,), cluster="ocp4-prod-a-site1", cluster_name="prod-a")
    assert found == [
        Unguarded("ocp4-prod-a-site1", "workers-hp", ("hp",), (HERZI_LABEL,), replace=True),
        Unguarded("ocp4-prod-a-site1", "prod-a-g12", ("g12",), (HERZI_LABEL,), replace=False),
    ]


def test_a_kubevirt_cluster_takes_no_agents_and_is_never_unguarded() -> None:
    values = {"platform": "kubevirt", "nodepool": [{"name": "workers"}]}
    assert unguarded(values, (HERZI_LABEL,), cluster="kv", cluster_name="kv") == []


def test_every_key_must_be_excluded() -> None:
    values = {"nodepool": [{"infraEnvName": DELL, "excludeAgentLabels": [HERZI_LABEL]}]}
    (pool,) = unguarded(values, (HERZI_LABEL, "example.com/used"), cluster="c", cluster_name="c")
    assert pool.missing == ("example.com/used",)
