"""FakeDay1Flavors: the day1 service's flavor answer from an in-memory table, for tests.

A cluster the table does not name follows no flavor, which is what day1
answers for every fixture cluster (none of their files names a flavor).
"""

from __future__ import annotations

from collections.abc import Iterable

from wingman_core.domain.users import User
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.errors import Day1UnavailableError
from wingman_day2.domain.flavors import FlavorAddons


class FakeDay1Flavors:
    """Day1 as day2 sees it, with hooks a test sets.

    - ``follow``: a cluster follows a flavor at a version, listing ``team/chart``s;
    - ``unknown``: day1 answers that the cluster's flavor add-ons cannot be read;
    - ``unavailable``: every call fails as a day1 that does not answer;
    - ``asked``: each call, ``(cluster name, username)``, in order.
    """

    def __init__(self) -> None:
        """No cluster follows a flavor, and day1 answers."""
        self._answers: dict[str, FlavorAddons] = {}
        self.unavailable = False
        self.asked: list[tuple[str, str]] = []

    def follow(self, cluster: str, flavor: str, version: str, addons: Iterable[str]) -> None:
        """``cluster`` follows ``flavor`` at ``version``, listing ``addons`` (``team/chart``)."""
        listed = frozenset((team, chart) for team, _, chart in (a.partition("/") for a in addons))
        self._answers[cluster] = FlavorAddons(cluster, flavor, version, listed)

    def unknown(self, cluster: str, flavor: str, version: str, error: str) -> None:
        """Day1 cannot read what ``flavor`` lists at ``version``."""
        self._answers[cluster] = FlavorAddons(cluster, flavor, version, None, error)

    async def flavor_addons(self, cluster: ClusterRef, *, as_user: User) -> FlavorAddons:
        """See Day1Flavors.flavor_addons."""
        self.asked.append((cluster.name, as_user.username))
        if self.unavailable:
            raise Day1UnavailableError(
                f"day1 reading {cluster.name}'s flavor: unreachable (ConnectError)",
                details={"cluster": cluster.name, "dependency": "day1"},
            )
        return self._answers.get(cluster.name, FlavorAddons(cluster.name))
