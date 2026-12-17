"""An edit of a flavor cluster's file keeps its flavor's locks (ADR-0075, point 2).

:meth:`FlavorLocks.problems` is what a person's edit is refused for besides
``cluster_file.edit_problems``: Edit cluster (``ClusterService.modify``) and
the edit of a pending merge request (``ApprovalService.update``). It measures
the file before and after the edit against the flavor at the version the
header names (ADR-0044) and lists each lock the edit breaks, and a change of
the header's link to the flavor (``domain.edit_locks``). A flavor's sync and
rollout move a cluster toward its flavor and are not checked here.

What is not checked: a file whose header names no flavor, or no version (as
before ADR-0075), and one whose flavor was deleted (its clusters are no longer
linked, ``SpecCatalog.delete``). A version the specs repo's history does not
have is refused, since its locks cannot be read (drift says ``unknown`` for the
same reason); a GitLab error while reading the flavor or the machine-config
catalogue is raised as it is (ADR-0004: a read error is never swallowed).
"""

from __future__ import annotations

from wingman_day1.application.machine_configs import MachineConfigService
from wingman_day1.application.specs import SpecCatalog
from wingman_day1.domain.cluster_file import load_values
from wingman_day1.domain.cluster_header import read_provenance
from wingman_day1.domain.edit_locks import edit_lock_problems, link_problems
from wingman_day1.domain.errors import InvalidClusterFileError
from wingman_day1.domain.names import HostedClusterNaming


class FlavorLocks:
    """The flavor locks a person's edit of a cluster file must keep."""

    def __init__(
        self, specs: SpecCatalog, machine_configs: MachineConfigService, naming: HostedClusterNaming
    ) -> None:
        """Read the flavor at a version from ``specs``, the hardware types from ``machine_configs``.

        ``naming`` gives the chart's ``clusterName`` from the file's stem, which
        the NodePools' names and the network configs' carry.
        """
        self._specs = specs
        self._machine_configs = machine_configs
        self._naming = naming

    async def problems(self, stem: str, current: str, edited: str) -> list[str]:
        """Why the edit of ``<stem>.yaml`` from ``current`` to ``edited`` breaks its flavor.

        Empty when the file follows no flavor at a version, or the edit breaks
        none of its locks. A file that does not parse, before or after, is
        ``edit_problems``' to report.
        """
        before = read_provenance(current)
        name, version = before.spec_name, before.spec_version
        if not name or not version:
            return []
        try:
            old, new = load_values(current), load_values(edited)
        except InvalidClusterFileError:
            return []
        if not await self._specs.exists(name):
            return []
        spec = await self._specs.at_version(name, version)
        if spec is None:
            return [
                f"# specVersion: flavor {name} v{version}, which the header names, is not in the "
                "specs repo's history, so the values it locks cannot be read and the edit cannot "
                "be checked against them; Sync to flavor first, which records its newest version"
            ]
        explicit = old.get("clusterName")
        cluster_name = self._naming.for_file(
            stem, explicit=str(explicit) if explicit else None
        ).cluster_name
        catalog = await self._machine_configs.catalog()
        problems = link_problems(before, read_provenance(edited))
        return problems + edit_lock_problems(
            spec, old, new, cluster_name=cluster_name, catalog=catalog
        )
