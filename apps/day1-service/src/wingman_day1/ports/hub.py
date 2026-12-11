"""An MCE hub's Kubernetes API, read only (ADR-0019)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from wingman_day1.domain.infra_env_pools import InfraEnvObservation
from wingman_day1.domain.machines import (
    AgentMachineObservation,
    AgentObservation,
    MachineObservation,
    MachineSetObservation,
)
from wingman_day1.domain.mce_capacity import NodeObservation
from wingman_day1.domain.status import HostedClusterObservation, NodePoolObservation


class HubApi(Protocol):
    """An MCE hub's Kubernetes API, read only.

    HostedClusters, NodePools and InfraEnvs, each cluster's Machines,
    MachineSets, AgentMachines and Agents (ADR-0038), the hub's own nodes
    and how many pods each runs, for placement's free pods (ADR-0050), and
    the used Agents herzi removes, for Inventory Management (ADR-0057).

    Raises ``HubNotConfiguredError``, ``HubObjectNotFoundError``,
    ``HubDeniedError`` or ``HubUnavailableError`` (``wingman_day1.domain.errors``).
    """

    async def hosted_cluster(
        self, mce: str, *, namespace: str, name: str
    ) -> HostedClusterObservation:
        """One HostedCluster."""
        ...

    async def node_pools(self, mce: str, *, namespace: str) -> list[NodePoolObservation]:
        """Every NodePool in a namespace, sorted by name."""
        ...

    async def infra_envs(self, mce: str, *, namespace: str | None) -> list[InfraEnvObservation]:
        """The InfraEnvs in ``namespace`` (or the whole hub), with their agentLabels, by name."""
        ...

    async def machines(self, mce: str, *, namespace: str) -> list[MachineObservation]:
        """CAPI Machines in a cluster's control-plane namespace, sorted by name."""
        ...

    async def machine_sets(self, mce: str, *, namespace: str) -> list[MachineSetObservation]:
        """CAPI MachineSets in a cluster's control-plane namespace, sorted by name."""
        ...

    async def agent_machines(self, mce: str, *, namespace: str) -> list[AgentMachineObservation]:
        """AgentMachines in a cluster's control-plane namespace, sorted by name."""
        ...

    async def agents(self, mce: str, *, namespace: str) -> list[AgentObservation]:
        """Agents in a HostedCluster's agent namespace, sorted by name."""
        ...

    async def nodes(self, mce: str) -> list[NodeObservation]:
        """The hub cluster's own nodes, sorted by name."""
        ...

    async def infra_env_agents(
        self, mce: str, *, infra_envs: Sequence[str], namespace: str | None
    ) -> list[AgentObservation]:
        """The Agents of these InfraEnvs, in ``namespace`` or the whole hub, sorted by name."""
        ...

    async def used_agents(
        self, mce: str, *, labels: Sequence[str], namespace: str | None
    ) -> list[AgentObservation]:
        """The Agents carrying one of these label keys, held by no AgentMachine, sorted by name.

        In ``namespace`` or the whole hub: herzi's used Agents once free
        (``domain/used_agents.py``), each once whichever keys it carries.
        """
        ...

    async def pods_per_node(self, mce: str) -> dict[str, int]:
        """How many pods that are not ``Succeeded`` or ``Failed`` each node runs.

        Across every namespace; a pod not bound to a node yet counts for none.
        """
        ...
