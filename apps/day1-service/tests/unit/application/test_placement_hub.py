"""What placement reads of a candidate MCE's hub, and its words when a read fails (ADR-0050)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import cast

import pytest

from wingman_day1.application.placement_hub import read_free_pods, read_pools
from wingman_day1.domain.errors import (
    HubDeniedError,
    HubError,
    HubNotConfiguredError,
    HubUnavailableError,
)
from wingman_day1.domain.infra_env_pools import InfraEnvObservation
from wingman_day1.domain.machines import INFRA_ENV_LABEL, AgentObservation
from wingman_day1.domain.mce_capacity import NodeObservation, free_pods
from wingman_day1.ports.hub import HubApi

MCE = "ocp4-prod-mce-site1-a"
NODES = [
    NodeObservation("master-0", True, False, True, 250),
    NodeObservation("worker-0", True, False, False, 250),
]
PODS = {"master-0": 40, "worker-0": 60}


class StubHub:
    """Answers the four reads placement makes; an error set for one raises it there."""

    def __init__(
        self, *, agents_error: HubError | None = None, error: HubError | None = None
    ) -> None:
        self.agents_error = agents_error
        self.error = error
        self.asked: list[tuple[str, object, object]] = []

    async def infra_env_agents(
        self, mce: str, *, infra_envs: Sequence[str], namespace: str | None
    ) -> list[AgentObservation]:
        self.asked.append(("agents", tuple(infra_envs), namespace))
        if self.agents_error is not None:
            raise self.agents_error
        return [
            AgentObservation("a1", labels={INFRA_ENV_LABEL: "dell-a"}),
            AgentObservation("a2", labels={INFRA_ENV_LABEL: "registered-only"}),
        ]

    async def infra_envs(self, mce: str, *, namespace: str | None) -> list[InfraEnvObservation]:
        self.asked.append(("infra_envs", mce, namespace))
        if self.error is not None:
            raise self.error
        return [InfraEnvObservation("hp-b"), InfraEnvObservation("dell-a")]

    async def nodes(self, mce: str) -> list[NodeObservation]:
        if self.error is not None:
            raise self.error
        return NODES

    async def pods_per_node(self, mce: str) -> dict[str, int]:
        return PODS


def hub(stub: StubHub) -> HubApi:
    return cast("HubApi", stub)


async def test_without_a_hub_or_needs_nothing_is_read() -> None:
    assert await read_pools(None, MCE, [("dell-a", 2)], namespace=None) == (([], []), None)
    stub = StubHub()
    assert await read_pools(hub(stub), MCE, [], namespace="agents") == (([], []), None)
    assert stub.asked == []
    assert await read_free_pods(None, MCE) == (None, None)


async def test_the_needed_infra_envs_agents_and_every_infra_env_the_mce_has() -> None:
    stub = StubHub()
    (agents, names), error = await read_pools(
        hub(stub), MCE, [("hp-b + dell-a", 2), ("dell-a", 1)], namespace="agents"
    )
    assert error is None
    assert [a.name for a in agents or ()] == ["a1", "a2"]
    assert names == ["dell-a", "hp-b", "registered-only"]
    assert ("agents", ("dell-a", "hp-b"), "agents") in stub.asked
    assert ("infra_envs", MCE, "agents") in stub.asked


@pytest.mark.parametrize(
    ("error", "words"),
    [
        (HubNotConfiguredError("no token"), f"Wingman has no token for {MCE} (MCE_TOKENS_FILE)."),
        (HubDeniedError("403"), "Its token may not list InfraEnvs (403)."),
        (HubUnavailableError("timed out"), "Its InfraEnvs could not be read: timed out."),
    ],
)
async def test_unread_infra_envs_say_why(error: HubError, words: str) -> None:
    (agents, names), why = await read_pools(
        hub(StubHub(error=error)), MCE, [("dell-a", 1)], namespace=None
    )
    assert names is None
    assert agents is not None
    assert why == words


async def test_unread_agents_leave_the_names_and_say_why() -> None:
    (agents, names), why = await read_pools(
        hub(StubHub(agents_error=HubDeniedError("403"))), MCE, [("dell-a", 1)], namespace=None
    )
    assert agents is None
    assert names == ["dell-a", "hp-b"]
    assert why == "Its token may not list Agents (403)."


async def test_the_free_pods_and_why_they_could_not_be_read() -> None:
    assert await read_free_pods(hub(StubHub()), MCE) == (free_pods(NODES, PODS), None)
    for error, words in (
        (HubNotConfiguredError("no token"), f"Wingman has no token for {MCE} (MCE_TOKENS_FILE)."),
        (HubDeniedError("403"), "its token may not list nodes and pods (403)."),
        (HubUnavailableError("timed out"), "timed out."),
    ):
        assert await read_free_pods(hub(StubHub(error=error)), MCE) == (None, words)
