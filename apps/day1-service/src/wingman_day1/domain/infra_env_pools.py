"""An InfraEnv's pool: the servers add-server-to-mce draws for it (ADR-0057's 3.54.0 amendment).

The platform's naming convention (2026-11-22): an InfraEnv is
``<flavor>-<mtl|kv<cpu>>-<zone>`` (``c200-mtl-az1``) and lists its flavor,
its size and its MCE's site as ``spec.agentLabels`` (``redbull.io/flavor``,
``redbull.io/size``, ``redbull.io/site``, and ``topology.kubernetes.io/zone``);
a server is ``ocp-<flavor>-<mtl|kv<cpu>>-<site>-<serial|mac>``. The zone is in
no server's name: it is where the server is cabled, which server-scan records
once an admin sets it (``ServerRow.zone``, lowercase).

add-server-to-mce's pool draw (team-redbull/workflows ``e698f81``) names its
servers from the three labels, in that order: ``^ocp-<flavor>-<size>-<site>-``,
case as given, and fails the run before anything is allocated
(``InfraEnvAgentLabelsError``) when a label is missing or not one lowercase
word, or the zone label is not ``az<N>``. An InfraEnv whose agentLabels carry
the zone label draws only the
servers server-scan has in that zone (server-scan's ``zone`` filter): a server
with no zone is never drawn into it (ADR-0057's 2026-12-17 amendment). One
without the label draws from every zone, the servers with no zone included. A
named install is matched to neither the names nor the zone by the workflow.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Final

from wingman_day1.domain.herzi_marks import HerziMarks
from wingman_day1.domain.servers import ServerRow

NAME_PREFIX: Final = "ocp-"
"""What every server name starts with."""
POOL_LABELS: Final = ("redbull.io/flavor", "redbull.io/size", "redbull.io/site")
"""The agentLabels whose values a pool's server names carry after ``ocp-``, in that order."""
POOL_WORD: Final = r"[a-z0-9]+"
"""A pool label's value: one lowercase word, as the workflow's pool draw accepts it."""
_POOL_WORD = re.compile(POOL_WORD)
ZONE_LABEL: Final = "topology.kubernetes.io/zone"
"""An InfraEnv's zone among its agentLabels: a pool draw into it takes only servers in that zone.
A KV cluster's NodePools stamp it on their nodes."""
ZONE_WORD: Final = r"az[1-9][0-9]*"
"""A zone as the convention writes it, and as the workflow's pool draw accepts it: ``az<N>``."""
_ZONE = re.compile(ZONE_WORD)


@dataclass(frozen=True, slots=True)
class InfraEnvObservation:
    """One InfraEnv on an MCE hub: its name, its ``spec.agentLabels`` and herzi's marks."""

    name: str
    agent_labels: Mapping[str, str] = field(default_factory=dict)
    herzi: HerziMarks = field(default_factory=HerziMarks)


def pool_label_problems(agent_labels: Mapping[str, str]) -> tuple[str, ...]:
    """Why the labels cannot name a pool draw's servers or zone, in the workflow's words.

    Empty when they can. The zone label is judged only when present, by the
    convention's ``az<N>`` (the workflow's ``pool_zone_problem``): any other value
    fails the run before anything is allocated, as a missing name label does.
    """
    problems: list[str] = []
    for key in POOL_LABELS:
        value = agent_labels.get(key)
        if not value:
            problems.append(f"{key} is missing")
        elif not _POOL_WORD.fullmatch(value):
            problems.append(f"{key}={value!r} is not one lowercase word of letters and digits")
    zone = agent_labels.get(ZONE_LABEL)
    if zone is not None and not _ZONE.fullmatch(zone):
        problems.append(f"{ZONE_LABEL}: {zone!r} is not `az<N>` (`az1`)")
    return tuple(problems)


@dataclass(frozen=True, slots=True)
class Pool:
    """An InfraEnv as Inventory Management matches servers to it.

    ``server_prefix`` is ``ocp-<flavor>-<size>-<site>-`` from its agentLabels,
    or ``None`` when they are unknown (not read: live status off, the hub
    unreadable) or cannot name servers (``label_problems``: the workflow
    refuses a pool draw into it).
    """

    infra_env: str
    server_prefix: str | None = None
    label_problems: tuple[str, ...] = ()
    herzi: HerziMarks = field(default_factory=HerziMarks)
    """What herzi marked on its InfraEnv (``domain/herzi_marks.py``); none when not read."""
    zone: str | None = None
    """Its zone label: a pool draw takes only the servers server-scan has in it. ``None``: no
    label, so a draw takes every zone's (and those with none); or its labels were not read."""

    @classmethod
    def observed(cls, infra_env: InfraEnvObservation) -> Pool:
        """The pool of an InfraEnv read from its MCE, its labels judged."""
        labels = infra_env.agent_labels
        problems = pool_label_problems(labels)
        prefix = None if problems else "-".join(labels[key] for key in POOL_LABELS)
        return cls(
            infra_env.name,
            server_prefix=f"{NAME_PREFIX}{prefix}-" if prefix is not None else None,
            label_problems=problems,
            herzi=infra_env.herzi,
            zone=labels.get(ZONE_LABEL) if prefix is not None else None,
        )

    @classmethod
    def unread(cls, infra_env: str) -> Pool:
        """A pool whose InfraEnv's labels Wingman could not read: its servers' names are unknown."""
        return cls(infra_env)

    def names(self, server: str) -> bool:
        """Whether its agentLabels name a server of this name (case as given), whatever its zone."""
        return self.server_prefix is not None and server.startswith(self.server_prefix)

    def draws(self, row: ServerRow) -> bool:
        """Whether a pool draw into it could take this server: named by it, in its zone if any."""
        return self.names(row.name) and (self.zone is None or row.zone == self.zone)

    def zoneless(self, row: ServerRow) -> bool:
        """Named by it but placed in no zone by server-scan: its zone's draw never takes it."""
        return self.zone is not None and self.names(row.name) and row.zone is None
