"""The day1 service as day2 reaches it: a hosted cluster's flavor add-ons (ADR-0075, point 9).

The only place day2 knows day1's API exists. Day2 reads the day1 repo itself
(``repositories.GitLabDay1Repository``), but what a cluster's flavor lists at
the version the cluster is on is read from the specs repo's history, which
is day1's (ADR-0044): day2 asks ``GET /api/day1/clusters/{name}/flavor-addons``.

It asks in the name of the person whose change needs it, with a short-lived
session of day2's own (the services share the session secret), issued by the
injected ``token`` callable, as day1 asks day2 for a rollout's installs
(ADR-0044). An admin's session names the cluster by its site and MCE.

``Day1UnavailableError`` means day1 did not answer usefully: the flavor is
then unknown, never "no flavor" (ADR-0004). Each call is counted on the
``wingman_dependency_*`` families as ``dependency="day1"`` (ADR-0010).
"""

from __future__ import annotations

import time
from collections.abc import Callable
from enum import StrEnum
from typing import Final
from urllib.parse import quote

import httpx

from wingman_core.domain.users import User
from wingman_core.observability.metrics import Dependency, Outcome, WingmanMetrics
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.errors import Day1UnavailableError
from wingman_day2.domain.flavors import FlavorAddons

FLAVOR_ADDONS_PATH: Final = "/api/day1/clusters/{name}/flavor-addons"


class Day1Operation(StrEnum):
    """Calls to the day1 service (``dependency="day1"``)."""

    FLAVOR_ADDONS = "flavor_addons"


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


class HttpDay1Flavors:
    """A ``Day1Flavors`` over day1's ``GET /api/day1/clusters/{name}/flavor-addons``."""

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
        start = self._timer()
        outcome = Outcome.OK
        try:
            return await self._read(cluster, as_user)
        except _Failed as failed:
            outcome = failed.outcome
            raise Day1UnavailableError(
                failed.detail, details={"cluster": cluster.name, "dependency": "day1"}
            ) from failed
        finally:
            if self._metrics is not None:
                self._metrics.observe_dependency(
                    Dependency.DAY1,
                    Day1Operation.FLAVOR_ADDONS,
                    outcome,
                    self._timer() - start,
                )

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
