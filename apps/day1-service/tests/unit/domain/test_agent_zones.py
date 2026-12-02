"""An InfraEnv off the convention, split by its Agents' zone labels (ADR-0073)."""

from __future__ import annotations

from wingman_day1.domain.agent_zones import split, to_split, with_spares
from wingman_day1.domain.infra_env_pools import InfraEnvObservation
from wingman_day1.domain.machines import AGENT_MACHINE_REF_LABEL, INFRA_ENV_LABEL, AgentObservation
from wingman_day1.domain.node_types import ZONE_LABEL, AgentCount, NodeType, Zone, node_types
from wingman_day1.domain.status import Condition

HP = "hp-gen11-site1-64c"
DELL = "dell-r660-site1-128c-1024gb-5tb"
FREE = (
    Condition("Bound", "False", "Unbound", ""),
    Condition("Connected", "True", "AgentIsConnected", ""),
    Condition("Validated", "True", "ValidationsPassing", ""),
)
BOUND = (Condition("Bound", "True", "Bound", ""),)


def agent(
    name: str, infra_env: str, zone: str | None = None, *, bound: bool = False
) -> AgentObservation:
    labels = {INFRA_ENV_LABEL: infra_env}
    if zone is not None:
        labels[ZONE_LABEL] = zone
    if bound:
        labels[AGENT_MACHINE_REF_LABEL] = f"machine-{name}"
    return AgentObservation(name, labels, approved=True, conditions=BOUND if bound else FREE)


def types(*names: str, labels: dict[str, dict[str, str]] | None = None) -> tuple[NodeType, ...]:
    return node_types(InfraEnvObservation(n, (labels or {}).get(n, {})) for n in names)


def test_only_an_infra_env_off_the_convention_is_split() -> None:
    assert to_split(types(HP, "r760-mtl-az1", "r760-mtl-az2", DELL)) == [DELL, HP]


def test_its_zones_are_those_its_agents_carry_each_counted_free_and_bound() -> None:
    agents = [
        agent("a", HP, "az2"),
        agent("b", HP, "az1", bound=True),
        agent("c", HP, "az1"),
        agent("d", HP, "az10"),
        agent("e", HP),
        agent("f", DELL, "az1"),
    ]
    found = {t.name: t for t in split(types(HP, "r760-mtl-az1"), agents)}
    assert found[HP] == NodeType(
        HP,
        (
            Zone("az1", HP, agents=AgentCount(2, 1, 1)),
            Zone("az2", HP, agents=AgentCount(1, 1, 0)),
            Zone("az10", HP, agents=AgentCount(1, 1, 0)),
        ),
        zone_label=True,
        unzoned_agents=1,
    ), "natural zone order; another InfraEnv's Agents are not its own"
    assert found["r760-mtl"] == types("r760-mtl-az1")[0], "a convention InfraEnv is never split"


def test_its_own_agent_labels_zone_is_a_zone_with_or_without_agents() -> None:
    labelled = types(HP, labels={HP: {ZONE_LABEL: "az3"}})
    (found,) = split(labelled, [agent("a", HP, "az1")])
    assert [(z.zone, z.agents) for z in found.zones] == [
        ("az1", AgentCount(1, 1, 0)),
        ("az3", AgentCount(0, 0, 0)),
    ]


def test_without_a_usable_zone_it_stays_one_nodepool_and_says_how_many_agents_lack_one() -> None:
    agents = [agent("a", HP), agent("b", HP, "Zone_A"), agent("c", HP, "a" * 64)]
    (found,) = split(types(HP), agents)
    assert found == NodeType(HP, (Zone(None, HP),), unzoned_agents=3), (
        "a zone that cannot end a NodePool's name is no zone"
    )
    (empty,) = split(types(HP), [])
    assert (empty.zone_label, empty.unzoned_agents) == (False, 0)


def test_every_zones_spares_are_its_free_agents_on_the_mce() -> None:
    """A convention zone's are its InfraEnv's; a split zone's, its count's free ones."""
    agents = [
        agent("a", "r760-mtl-az1"),
        agent("b", "r760-mtl-az1"),
        agent("c", "r760-mtl-az1", bound=True),
        agent("d", HP, "az1"),
        agent("e", HP, "az1", bound=True),
        agent("f", HP, "az2"),
    ]
    split_types = split(types(HP, "r760-mtl-az1", "r760-mtl-az2", DELL), agents)
    spread = with_spares(split_types, agents)
    found = {t.name: [(z.zone, z.spares) for z in t.zones] for t in spread}
    assert found == {
        "r760-mtl": [("az1", 2), ("az2", 0)],
        HP: [("az1", 1), ("az2", 1)],
        DELL: [(None, 0)],
    }
