"""What placement reads of a candidate MCE's own API (ADR-0050).

Each read says why it failed instead of raising, in the placement panel's
words; without a hub (live MCE reads off) there is nothing to read.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Sequence

from wingman_day1.application.placement_inputs import Need
from wingman_day1.domain.errors import HubDeniedError, HubError, HubNotConfiguredError
from wingman_day1.domain.machines import AgentObservation
from wingman_day1.domain.mce_capacity import FreePods, free_pods, infra_envs_in
from wingman_day1.ports.hub import HubApi


async def read_pools(
    hub: HubApi | None, mce: str, needs: Sequence[Need], *, namespace: str | None
) -> tuple[tuple[list[AgentObservation] | None, list[str] | None], str | None]:
    """The MCE's Agents of the needed InfraEnvs and its InfraEnvs' names, or why not.

    Either is ``None`` when it could not be read: unread InfraEnvs leave the
    servers check unknown, unread Agents only the spares. An InfraEnv Agents
    are registered in is on the MCE, listed or not.
    """
    if not needs or hub is None:
        return ([], []), None
    wanted = sorted({name for node, _ in needs for name in infra_envs_in(node)})
    (agents, agents_error), (found, found_error) = await asyncio.gather(
        read_hub(
            mce,
            "Agents",
            hub.infra_env_agents(mce, infra_envs=wanted, namespace=namespace),
        ),
        read_hub(mce, "InfraEnvs", hub.infra_envs(mce, namespace=namespace)),
    )
    names = None
    if found is not None:
        registered = {agent.infra_env for agent in agents or () if agent.infra_env}
        names = sorted({infra_env.name for infra_env in found} | registered)
    return (agents, names), found_error or agents_error


async def read_free_pods(hub: HubApi | None, mce: str) -> tuple[FreePods | None, str | None]:
    """The MCE's free pods, or why its nodes and pods could not be read."""
    if hub is None:
        return None, None
    try:
        nodes, pods = await asyncio.gather(hub.nodes(mce), hub.pods_per_node(mce))
    except HubNotConfiguredError:
        return None, f"Wingman has no token for {mce} (MCE_TOKENS_FILE)."
    except HubDeniedError as exc:
        return None, f"its token may not list nodes and pods ({exc})."
    except HubError as exc:
        return None, f"{exc}."
    return free_pods(nodes, pods), None


async def read_hub[T](mce: str, what: str, read: Awaitable[T]) -> tuple[T | None, str | None]:
    """A read of an MCE's hub, or why it failed, in the words the pages show."""
    try:
        return await read, None
    except HubNotConfiguredError:
        return None, f"Wingman has no token for {mce} (MCE_TOKENS_FILE)."
    except HubDeniedError as exc:
        return None, f"Its token may not list {what} ({exc})."
    except HubError as exc:
        return None, f"Its {what} could not be read: {exc}."
