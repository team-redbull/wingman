"""The day1 service as day2 reaches it: a cluster's flavor add-ons and the change freezes.

The only place day2 knows day1's API exists. Day2 reads the day1 repo itself
(``repositories.GitLabDay1Repository``), but what a cluster's flavor lists at
the version the cluster is on is read from the specs repo's history, which
is day1's (ADR-0044): day2 asks ``GET /api/day1/clusters/{name}/flavor-addons``
(ADR-0075, point 9). The change freezes are day1's policies, read and
judged there (ADR-0079): day2 asks ``GET /api/day1/freezes`` before each write.

It asks in the name of the person whose change needs it, with a short-lived
session of day2's own (the services share the session secret), issued by the
injected ``token`` callable, as day1 asks day2 for a rollout's installs
(ADR-0044). An admin's session names the cluster by its site and MCE. The
freezes are asked as :data:`SERVICE_USER`, an admin, so a scope names its MCEs
whoever writes (a team's member may not be an admin).

``Day1UnavailableError`` means day1 did not answer usefully: the flavor, or
the freezes, are then unknown, never "none" (ADR-0004). Each call is counted on the
``wingman_dependency_*`` families as ``dependency="day1"`` (ADR-0010).
"""

from __future__ import annotations

import datetime as dt
import time
from collections.abc import Awaitable, Callable
from enum import StrEnum
from typing import Final
from urllib.parse import quote

import httpx

from wingman_core.domain.freezes import Freeze
from wingman_core.domain.users import Role, User
from wingman_core.observability.metrics import Dependency, Outcome, WingmanMetrics
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.errors import Day1UnavailableError
from wingman_day2.domain.flavors import FlavorAddons

FLAVOR_ADDONS_PATH: Final = "/api/day1/clusters/{name}/flavor-addons"
FREEZES_PATH: Final = "/api/day1/freezes"
SERVICE_USER: Final = User("wingman-day2", Role.ADMIN)
"""Whom day2 asks for the freezes as: the service itself, an admin (ADR-0068's names)."""


class Day1Operation(StrEnum):
    """Calls to the day1 service (``dependency="day1"``)."""

    FLAVOR_ADDONS = "flavor_addons"
    FREEZES = "freezes"


class _Failed(Exception):
    """A call that did not answer usefully: how it ended, and why in words."""

    def __init__(self, outcome: Outcome, detail: str) -> None:
        super().__init__(detail)
        self.outcome = outcome
        self.detail = detail


def _outcome_of(status: int) -> Outcome:
    if status in (401, 403):
        return Outcome.DENIED
    if status == 404:
        return Outcome.NOT_FOUND
    return Outcome.UNAVAILABLE if status >= 500 else Outcome.REJECTED


def _text(raw: object, what: str) -> str | None:
    if raw is None or isinstance(raw, str):
        return raw
    raise TypeError(f"{what} is not a string")


def parse_flavor_addons(raw: object) -> FlavorAddons:
    """Day1's answer; anything else raises ``TypeError``/``KeyError``/``ValueError``."""
    if not isinstance(raw, dict):
        raise TypeError("the answer is not an object")
    cluster = raw["cluster"]
    if not isinstance(cluster, str) or not cluster:
        raise ValueError("the answer names no cluster")
    items = raw["addons"]
    addons: frozenset[tuple[str, str]] | None = None
    if items is not None:
        if not isinstance(items, list):
            raise TypeError("addons is not a list")
        keys: set[tuple[str, str]] = set()
        for item in items:
            team, name = item["team"], item["name"]
            if not (isinstance(team, str) and team and isinstance(name, str) and name):
                raise ValueError("an add-on has no team or name")
            keys.add((team, name))
        addons = frozenset(keys)
    return FlavorAddons(
        cluster=cluster,
        flavor=_text(raw["flavor"], "flavor"),
        version=_text(raw["version"], "version"),
        addons=addons,
        error=_text(raw.get("error"), "error"),
    )


def _time(raw: object, what: str) -> dt.datetime | None:
    if raw is None:
        return None
    if not isinstance(raw, str):
        raise TypeError(f"{what} is not a time")
    at = dt.datetime.fromisoformat(raw)
    if at.tzinfo is None:
        raise ValueError(f"{what} has no timezone")
    return at


def _names(raw: object, what: str) -> tuple[str, ...]:
    if not isinstance(raw, list) or not all(isinstance(n, str) for n in raw):
        raise TypeError(f"{what} is not a list of names")
    return tuple(raw)


def parse_freezes(raw: object) -> list[Freeze]:
    """Day1's ``GET /freezes`` answer to an admin; anything else raises as the flavor's does."""
    if not isinstance(raw, dict) or not isinstance(raw["freezes"], list):
        raise TypeError("the answer lists no freezes")
    found = []
    for item in raw["freezes"]:
        until = _time(item["until"], "until")
        if until is None:
            raise ValueError("a freeze has no end")
        found.append(
            Freeze(
                name=_text(item["name"], "name") or "",
                reason=_text(item["reason"], "reason") or "",
                until=until,
                starts=_time(item["starts"], "starts"),
                sites=_names(item["sites"], "sites"),
                mces=_names(item["mces"], "mces"),
            )
        )
    return found


class HttpDay1Flavors:
    """Day1's ``GET /api/day1/clusters/{name}/flavor-addons`` and ``GET /api/day1/freezes``.

    A ``Day1Flavors`` and a ``Day1Freezes``: one client, one timeout.
    """

    def __init__(
        self,
        *,
        base_url: str,
        token: Callable[[User], str],
        timeout_seconds: float = 5.0,
        metrics: WingmanMetrics | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        timer: Callable[[], float] = time.perf_counter,
    ) -> None:
        """Call day1 at ``base_url`` (e.g. ``http://wingman-day1:8001``) as ``token(user)``."""
        self._token = token
        self._metrics = metrics
        self._timer = timer
        self._client = httpx.AsyncClient(
            base_url=base_url.rstrip("/"),
            timeout=httpx.Timeout(timeout_seconds),
            transport=transport,
            headers={"Accept": "application/json"},
        )

    async def aclose(self) -> None:
        """Close the HTTP client."""
        await self._client.aclose()

    async def flavor_addons(self, cluster: ClusterRef, *, as_user: User) -> FlavorAddons:
        """See Day1Flavors.flavor_addons."""
        details = {"cluster": cluster.name, "dependency": "day1"}
        read = self._read(cluster, as_user)
        return await self._counted(Day1Operation.FLAVOR_ADDONS, read, details)

    async def freezes(self) -> list[Freeze]:
        """See Day1Freezes.freezes."""
        return await self._counted(Day1Operation.FREEZES, self._freezes(), {"dependency": "day1"})

    async def _counted[T](
        self, operation: Day1Operation, call: Awaitable[T], details: dict[str, str]
    ) -> T:
        start = self._timer()
        outcome = Outcome.OK
        try:
            return await call
        except _Failed as failed:
            outcome = failed.outcome
            raise Day1UnavailableError(failed.detail, details=details) from failed
        finally:
            if self._metrics is not None:
                self._metrics.observe_dependency(
                    Dependency.DAY1, operation, outcome, self._timer() - start
                )

    async def _freezes(self) -> list[Freeze]:
        what = "day1 reading the change freezes"
        try:
            response = await self._client.get(
                FREEZES_PATH, headers={"Authorization": f"Bearer {self._token(SERVICE_USER)}"}
            )
        except httpx.TransportError as exc:
            raise _Failed(
                Outcome.UNAVAILABLE, f"{what}: unreachable ({type(exc).__name__})"
            ) from exc
        if response.status_code != 200:
            raise _Failed(
                _outcome_of(response.status_code), f"{what}: answered {response.status_code}"
            )
        try:
            return parse_freezes(response.json())
        except (ValueError, KeyError, TypeError) as exc:
            raise _Failed(Outcome.ERROR, f"{what}: its answer could not be read") from exc

    async def _read(self, cluster: ClusterRef, user: User) -> FlavorAddons:
        what = f"day1 reading {cluster.name}'s flavor"
        try:
            response = await self._client.get(
                FLAVOR_ADDONS_PATH.format(name=quote(cluster.name, safe="")),
                params={"site": cluster.site, "mce": cluster.mce},
                headers={"Authorization": f"Bearer {self._token(user)}"},
            )
        except httpx.TransportError as exc:
            raise _Failed(
                Outcome.UNAVAILABLE, f"{what}: unreachable ({type(exc).__name__})"
            ) from exc
        if response.status_code != 200:
            raise _Failed(
                _outcome_of(response.status_code), f"{what}: answered {response.status_code}"
            )
        try:
            return parse_flavor_addons(response.json())
        except (ValueError, KeyError, TypeError) as exc:
            raise _Failed(Outcome.ERROR, f"{what}: its answer could not be read") from exc
