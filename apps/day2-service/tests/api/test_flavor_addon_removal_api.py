"""``DELETE /clusters/{cluster}/addons/{team}/{addon}`` keeps a flavor's add-ons (ADR-0075, 9).

The refusals are RFC 9457 problems (ADR-0004): the flavor's add-on and the
flavor day1 cannot read are ``422 VALIDATION_ERROR`` with their ``rule``, and
a day1 that does not answer is ``502 DEPENDENCY_UNAVAILABLE``. Each opens
nothing; any other add-on of the cluster is removed as before.
"""

from __future__ import annotations

from typing import Any

import httpx

from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day2.infrastructure.fake_day1 import FakeDay1Flavors

HERZI = "hosted:site1:prod:ocp4-prod-mce-site1-a:ocp4-prod-herzi-site1"
NAME = "ocp4-prod-herzi-site1"
REMOVE = f"/api/day2/clusters/{NAME}/addons/redbull/cluster-roles"


def problem(response: httpx.Response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert (body["status"], body["code"]) == (status, code)
    return body


async def no_merge_requests(gitlab: InMemoryGitLab) -> bool:
    redbull = (await gitlab.get_project("sigs/redbull")).id
    return await gitlab.list_merge_requests(redbull) == []


async def test_removing_a_flavor_addon_is_refused_naming_the_flavor(
    jane: httpx.AsyncClient, flavors: FakeDay1Flavors, gitlab: InMemoryGitLab
) -> None:
    flavors.follow(NAME, "gold", "3", ["redbull/cluster-roles"])
    body = problem(await jane.delete(REMOVE), 422, "VALIDATION_ERROR")
    assert body["detail"] == (
        f"{NAME}: the add-on redbull/cluster-roles comes from its flavor gold v3; "
        "remove it from the flavor instead"
    )
    assert body["details"] == {
        "rule": "flavor-addon",
        "cluster": HERZI,
        "addon": "redbull/cluster-roles",
        "flavor": "gold",
        "version": "3",
    }
    assert flavors.asked == [(NAME, "jane")]
    assert await no_merge_requests(gitlab)


async def test_a_flavor_day1_cannot_read_and_a_day1_that_does_not_answer_refuse_it_too(
    jane: httpx.AsyncClient, flavors: FakeDay1Flavors, gitlab: InMemoryGitLab
) -> None:
    flavors.unknown(NAME, "gold", "3", "flavor 'gold' v3 is not in the specs repo")
    body = problem(await jane.delete(REMOVE), 422, "VALIDATION_ERROR")
    assert body["details"]["rule"] == "flavor-unknown"

    flavors.unavailable = True
    body = problem(await jane.delete(REMOVE), 502, "DEPENDENCY_UNAVAILABLE")
    assert body["detail"] == f"day1 reading {NAME}'s flavor: unreachable (ConnectError)"
    assert body["details"] == {"cluster": NAME, "dependency": "day1"}
    assert await no_merge_requests(gitlab)


async def test_an_addon_the_flavor_does_not_list_is_removed_as_before(
    jane: httpx.AsyncClient, flavors: FakeDay1Flavors
) -> None:
    flavors.follow(NAME, "gold", "3", ["redbull/bmhgen"])
    response = await jane.delete(REMOVE)
    assert response.status_code == 200, response.text
    assert response.json()["title"] == (
        f"[Wingman/Day2] Remove addon redbull/cluster-roles from {NAME}"
    )
