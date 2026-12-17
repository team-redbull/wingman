"""Node types: the kind of server a customer picks, an InfraEnv without its zone (ADR-0072).

The platform's naming convention (2026-11-22) names an InfraEnv
``<flavor>-<size>-<zone>`` (``r760-mtl-az1``): ``<size>`` is ``mtl`` for bare
metal or ``kv<cpu>`` for a KubeVirt VM of that many vCPUs, ``<zone>`` is
``az<n>``, and ``<flavor>`` carries its variant letter (``c200n`` is another
node type than ``c200``: an extra NIC). The InfraEnv's
``topology.kubernetes.io/zone`` agentLabel names its zone. A customer speaks
of the kind of server and where it sits, not of InfraEnvs: the **node type**
is the name without its zone (``r760-mtl``), and the node type's InfraEnvs on
an MCE are its **zones** (``r760-mtl-az1``, ``r760-mtl-az2``, ...).

The zone may be absent (workflows 037e7a8, 2026-12-10): ``<flavor>-<size>``
(``c300-mtl``) is an **unzoned** InfraEnv, for servers that can't be zoned (a
current kind of server, not a legacy one). It has no zone and its Agents carry
no zone label. The user (2026-12-17): a customer's node type always has its
zones (``c300-mtl-az1``, ...); where the MCE also has the unzoned ``c300-mtl``
it is one more of the node type's InfraEnvs, its zone ``None``, listed first
(:func:`node_types`), a NodePool only when it gets nodes (``zone_inputs``).
create-vm refuses an unzoned KubeVirt InfraEnv (``c300-kv32``): a VM is made on
one of its zone's KV clusters (:func:`kubevirt_zone_problem`), so it is never
one of a node type's InfraEnvs.

- **The node type is the name's** (:func:`split`), so a cluster file's
  NodePools group the same way whether the MCE is read or not: a name that
  follows the convention is ``<flavor>-<size>``; any other
  (``dell-r660-site1-128c-1024gb-5tb``, from before the convention) is its
  own node type, with one zone.
- **The zone is the hub's label** where the hub is read, else the name's
  (:func:`zone_of`); an unzoned InfraEnv, and a name off the convention
  without the label, have none (``None``).

Without the hub (live status off, or the hub unreadable) a node type's zones
are inferred from the day1 repo (``site_zones``): each zone's InfraEnv is the
convention's ``<node type>-<zone>`` (:func:`infra_env_name`), not
``confirmed`` on the MCE.

A server is ``ocp-<flavor>-<size>-<site>-<serial>`` (:func:`parse_server`):
server-scan's servers say which node types the fleet has, and how many of
each a site has (``server_supply``). The site is one word of the pool draw's
labels (``infra_env_pools``); the zone is in no server's name.

This is the only parser of the convention in day1 (the web's is
``apps/web/lib/node-types.ts``): a KV cluster's bare-metal pool
(``kv_create``) is a node type of size ``mtl``.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Final

from wingman_day1.domain.infra_env_pools import (
    NAME_PREFIX,
    POOL_WORD,
    ZONE_LABEL,
    ZONE_WORD,
    InfraEnvObservation,
)

BARE_METAL: Final = "mtl"
"""The size of a bare-metal InfraEnv; a KubeVirt one's is ``kv<cpu>``."""
_FLAVOR: Final = r"[a-z][0-9a-z]*"
_SIZE: Final = r"mtl|kv[1-9][0-9]*"
_CONVENTION = re.compile(rf"^(?P<flavor>{_FLAVOR})-(?P<size>{_SIZE})(?:-(?P<zone>{ZONE_WORD}))?$")
"""The convention's grammar exactly, as the platform's workflows parse it
(``shared/infraenv_names.py``): a flavor starts with a letter and carries its optional
variant letter (``c200``, ``c200n``, ``c200d``), a VM's vCPUs are a positive number, a zone
is ``az<n>`` and may be left out (an unzoned InfraEnv, ``c300-mtl``)."""
_NODE_TYPE = re.compile(rf"^{_FLAVOR}-(?:{_SIZE})$")
"""A node type under the convention: an InfraEnv's name without its zone (``c200-kv2``), the
name of an unzoned InfraEnv too."""
_SERVER = re.compile(
    rf"^{NAME_PREFIX}(?P<flavor>{_FLAVOR})-(?P<size>{_SIZE})"
    rf"-(?P<site>{POOL_WORD})-(?P<serial>[0-9A-Za-z]+)$"
)
"""A server under the convention: the pool draw's ``ocp-<flavor>-<size>-<site>-`` and its serial
(bare metal) or the VM's own eight letters and digits."""
_ZONE = re.compile(rf"^{ZONE_WORD}$")
UNZONED_KUBEVIRT: Final = (
    "has no zone: a VM is made on one of its zone's KV clusters, so a KubeVirt InfraEnv must "
    "be `<flavor>-kv<cpu>-<zone>` (`c200-kv32-az1`)"
)
"""Why the platform's create-vm refuses an unzoned KubeVirt InfraEnv, in its words (its 422)."""


@dataclass(frozen=True, slots=True)
class InfraEnvName:
    """An InfraEnv's name under the convention: ``<flavor>-<size>[-<zone>]``."""

    flavor: str
    size: str
    zone: str | None
    """``None``: an unzoned InfraEnv (``c300-mtl``), for servers that can't be zoned."""

    @property
    def node_type(self) -> str:
        """``<flavor>-<size>``: the name without its zone."""
        return f"{self.flavor}-{self.size}"

    @property
    def kubevirt(self) -> bool:
        """Its hosts are VMs (``kv<cpu>``), not bare-metal servers (``mtl``)."""
        return self.size != BARE_METAL


@dataclass(frozen=True, slots=True)
class ServerName:
    """A server's name under the convention: ``ocp-<flavor>-<size>-<site>-<serial>``."""

    flavor: str
    size: str
    site: str
    serial: str

    @property
    def node_type(self) -> str:
        """``<flavor>-<size>``: the node type it serves, in whichever zone it is cabled."""
        return f"{self.flavor}-{self.size}"


def parse_server(name: str) -> ServerName | None:
    """``ocp-c200-mtl-site1-fch2145v1ab`` as its parts; ``None`` for a name off the convention."""
    found = _SERVER.match(name)
    if found is None:
        return None
    return ServerName(found["flavor"], found["size"], found["site"], found["serial"])


def is_node_type(name: str) -> bool:
    """Whether ``name`` is a node type of the convention (``c200-mtl``), spread over zones."""
    return _NODE_TYPE.match(name) is not None


def is_zone(name: str) -> bool:
    """Whether ``name`` is a zone of the convention, ``az<n>``."""
    return _ZONE.match(name) is not None


def infra_env_name(node_type: str, zone: str) -> str:
    """The convention's InfraEnv of a node type in a zone: ``c200-kv2`` in ``az1``."""
    return f"{node_type}-{zone}"


def parse(infra_env: str) -> InfraEnvName | None:
    """``r760-mtl-az1`` as its flavor, size and zone; ``None`` for a name off the convention.

    An unzoned InfraEnv (``c300-mtl``) has the zone ``None``.
    """
    found = _CONVENTION.match(infra_env)
    return InfraEnvName(found["flavor"], found["size"], found["zone"]) if found else None


def is_unzoned(infra_env: str) -> bool:
    """Whether ``infra_env`` is an unzoned InfraEnv of the convention (``c300-mtl``)."""
    found = parse(infra_env)
    return found is not None and found.zone is None


def kubevirt_zone_problem(infra_env: str) -> str | None:
    """create-vm's refusal of an unzoned KubeVirt InfraEnv (``c300-kv32``); ``None`` for any other.

    No VM can be made for it (the workflows' ``vm_lifecycle/router.py``), so a
    NodePool on it would wait for hosts forever.
    """
    found = parse(infra_env)
    if found is None or found.zone is not None or not found.kubevirt:
        return None
    return f"InfraEnv {infra_env} {UNZONED_KUBEVIRT}"


@dataclass(frozen=True, slots=True)
class Placed:
    """Where an InfraEnv sits for a customer: its node type and its zone."""

    node_type: str
    zone: str | None
    """``None``: the name names no zone (an unzoned InfraEnv, or one off the convention) and
    the hub gave none."""


def split(infra_env: str) -> Placed:
    """The node type and zone of an InfraEnv, from its name alone."""
    found = parse(infra_env)
    return Placed(found.node_type, found.zone) if found else Placed(infra_env, None)


def node_type_of(infra_env: str) -> str:
    """The node type of an InfraEnv: ``r760-mtl`` for ``r760-mtl-az1``, else the whole name."""
    return split(infra_env).node_type


def zone_of(infra_env: str, agent_labels: Mapping[str, str] | None = None) -> str | None:
    """The zone of an InfraEnv: its zone label when the hub gave one, else its name's."""
    label = (agent_labels or {}).get(ZONE_LABEL)
    return label if label else split(infra_env).zone


@dataclass(frozen=True, slots=True)
class AgentCount:
    """An InfraEnv's Agents carrying one zone label: how many, free and bound (``agent_zones``)."""

    total: int
    free: int
    """The Agent provider would take it now (``free_agents.why_not_free``) and it carries no
    used-Agent label (``used_agents``: herzi retires it)."""
    bound: int
    """A cluster's Machine holds it."""


@dataclass(frozen=True, slots=True)
class Zone:
    """One zone of a node type on an MCE: the InfraEnv that serves it."""

    zone: str | None
    infra_env: str
    confirmed: bool = True
    """Seen on the MCE's hub; ``False`` when inferred from the day1 repo."""
    agents: AgentCount | None = None
    """Of a zone-label split (:attr:`NodeType.zone_label`): its InfraEnv's Agents with the zone."""
    spares: int | None = None
    """Its free Agents on the MCE, kept for repairs, used ones left out
    (``agent_zones.with_spares``); ``None``: not read (no hub, or its Agents not listed)."""


@dataclass(frozen=True, slots=True)
class NodeType:
    """A node type on an MCE and its zones, in zone order."""

    name: str
    zones: tuple[Zone, ...]
    zone_label: bool = False
    """Its zones are its one InfraEnv's Agents' zone labels, a NodePool each (``agent_zones``)."""
    unzoned_agents: int | None = None
    """Of an InfraEnv off the convention, with the split on: its Agents with no zone label."""


def natural(text: str | None) -> tuple[object, ...]:
    """``az2`` before ``az10``; an unnamed zone first."""
    if text is None:
        return ()
    return tuple(int(part) if part.isdigit() else part for part in re.split(r"(\d+)", text))


def node_types(infra_envs: Iterable[InfraEnvObservation]) -> tuple[NodeType, ...]:
    """The node types an MCE's InfraEnvs make, by name, each with its zones.

    An unzoned InfraEnv is its node type's zone ``None``, first; an unzoned KubeVirt one,
    which no VM can be made for, is none.
    """
    grouped: dict[str, list[Zone]] = {}
    for infra_env in infra_envs:
        if kubevirt_zone_problem(infra_env.name):
            continue
        zone = zone_of(infra_env.name, infra_env.agent_labels)
        grouped.setdefault(node_type_of(infra_env.name), []).append(Zone(zone, infra_env.name))
    return tuple(
        NodeType(name, tuple(sorted(zones, key=lambda z: (natural(z.zone), z.infra_env))))
        for name, zones in sorted(grouped.items())
    )
