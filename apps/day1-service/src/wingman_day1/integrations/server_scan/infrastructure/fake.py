"""FakeServerInventory: server-scan in memory (ADR-0038).

Tests seed it directly; ``DAY1_FAKE_FLEET=true`` (development only) seeds it
from ``dev/fleet-fixtures/servers.yaml``, written in server-scan's own row
shape and read by the HTTP adapter's parser (day1's ``fakes.fleet.load_fleet``).
It raises the same domain errors as the real adapter. The fake workflows
change its rows as they move a server (``replace``).

A KV cluster's VMs (ADR-0074) are its ``vms``, which ``managed_by`` answers by
manager id; ``DAY1_FAKE_FLEET`` seeds them from ``dev/fleet-fixtures/kv-vms.yaml``,
in server-scan's server-list shape, read by the adapter's parser
(:func:`load_vms`). They are not in ``rows``, so the demo's Nodes tabs,
placement and Inventory Management stay as they are (server-scan's own rows
list VMs too).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Final

import yaml

from wingman_day1.domain.errors import ServerNotFoundError, ServerScanUnavailableError
from wingman_day1.domain.servers import (
    MANAGER_SERVERS_LIMIT,
    ManagedServer,
    ManagerServers,
    ServerDetail,
    ServerRow,
)
from wingman_day1.integrations.server_scan.infrastructure.parse import managed_server

FLEET_FILE: Final = Path("dev/fleet-fixtures/servers.yaml")
VMS_FILE: Final = Path("dev/fleet-fixtures/kv-vms.yaml")


class FakeServerInventory:
    """A ``ServerInventory`` over seeded rows; ``unavailable`` fails every call, as if down."""

    def __init__(
        self,
        rows: Iterable[ServerRow] = (),
        *,
        vms: Iterable[ManagedServer] = (),
        unavailable: bool = False,
    ) -> None:
        """Seed the fleet's rows and the KV clusters' VMs."""
        self._rows = {row.id: row for row in rows}
        self._vms = tuple(vms)
        self.unavailable = unavailable
        self.server_reads = 0
        """How many times ``server`` was called (the uninstall's fresh read)."""
        self.manager_reads: list[str] = []
        """Every manager id ``managed_by`` was asked for, in order."""
        self._before_read: list[Callable[[], None]] = []

    def before_read(self, hook: Callable[[], None]) -> None:
        """Run ``hook`` before every read: the fake workflow moves its runs on."""
        self._before_read.append(hook)

    def by_id(self, server_id: str) -> ServerRow | None:
        """The server with this id."""
        return self._rows.get(server_id)

    def by_name(self, name: str) -> ServerRow | None:
        """The server with this name, ignoring case."""
        return next((r for r in self._rows.values() if r.name.lower() == name.lower()), None)

    def replace(self, row: ServerRow) -> None:
        """Put ``row`` in place of the server with its id."""
        self._rows[row.id] = row

    def snapshot(self) -> list[ServerRow]:
        """Every server now, by name, without running the read hooks (a fake workflow's look)."""
        return sorted(self._rows.values(), key=lambda row: row.name)

    async def rows(self) -> list[ServerRow]:
        """See ServerInventory.rows: by name."""
        self._read()
        return self.snapshot()

    async def server(self, server_id: str) -> ServerDetail:
        """See ServerInventory.server."""
        self._read()
        self.server_reads += 1
        row = self._rows.get(server_id)
        if row is None:
            raise ServerNotFoundError(f"server-scan has no server {server_id!r} (fake)")
        return ServerDetail(id=row.id, name=row.name, cluster_name=row.cluster_name)

    async def managed_by(self, manager_id: str) -> ManagerServers:
        """See ServerInventory.managed_by: the seeded VMs of that manager, by name."""
        self._read()
        self.manager_reads.append(manager_id)
        mine = sorted((vm for vm in self._vms if vm.manager_id == manager_id), key=_name)
        truncated = len(mine) > MANAGER_SERVERS_LIMIT
        return ManagerServers(manager_id, tuple(mine[:MANAGER_SERVERS_LIMIT]), truncated)

    def _read(self) -> None:
        if self.unavailable:
            raise ServerScanUnavailableError("server-scan unreachable (fake)")
        for hook in self._before_read:
            hook()


def _name(vm: ManagedServer) -> str:
    return vm.name


def default_fleet_file() -> Path:
    """``dev/fleet-fixtures/servers.yaml`` of this checkout."""
    return _above(FLEET_FILE)


def default_vms_file() -> Path:
    """``dev/fleet-fixtures/kv-vms.yaml`` of this checkout."""
    return _above(VMS_FILE)


def load_vms(path: Path) -> list[ManagedServer]:
    """The VMs (``items``, in server-scan's ``GET /api/v1/servers`` item shape) of a fixture."""
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or not isinstance(raw.get("items"), list):
        raise TypeError(f"{path}: expected a mapping with an 'items' list")
    return [managed_server(item) for item in raw["items"]]


def _above(relative: Path) -> Path:
    for parent in Path(__file__).resolve().parents:
        candidate = parent / relative
        if candidate.is_file():
            return candidate
    raise FileNotFoundError(f"{relative} not found above this file")
