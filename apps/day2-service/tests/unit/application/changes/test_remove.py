"""Remove: not a fleet default from one destination (ADR-0053), nor a flavor's add-on (ADR-0075).

A flavor's add-ons stay on its clusters (ADR-0075, point 9): day1 is asked
what the cluster's flavor lists, in the name of the person who asked, and a
day1 that cannot tell refuses the removal too.
"""

from __future__ import annotations

import pytest

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day2.application.changes.remove import refuse_flavor_addon, refuse_fleet_default
from wingman_day2.application.services import Day2Services
from wingman_day2.application.topology import ClusterSummary
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.errors import ChangeRefusedError, Day1UnavailableError
from wingman_day2.domain.platform import AppSource, PlannedApp
from wingman_day2.infrastructure.fake_day1 import FakeDay1Flavors

HERZI = ClusterRef.parse("hosted:site1:prod:ocp4-prod-mce-site1-a:ocp4-prod-herzi-site1")
SUMMARY = ClusterSummary(HERZI, "4.16.27", ("redbull",), in_day1=True)
PROD_MCE = "mce:site1:prod:ocp4-prod-mce-site1-a"


def test_a_fleet_default_is_refused_with_where_its_values_are_set() -> None:
    app = PlannedApp("redbull", HERZI, "bmhgen", AppSource.FLEET_DEFAULT, "4.16.27")
    with pytest.raises(ChangeRefusedError) as raised:
        refuse_fleet_default(app, SUMMARY)
    assert raised.value.details == {
        "rule": "fleet-default-remove",
        "path": "defaults/hosted-clusters/bmhgen",
        "addon": "/addons/redbull/bmhgen",
        "operator": "/teams/redbull/operators/bmhgen",
    }
    assert raised.value.detail.startswith(
        "bmhgen reaches ocp4-prod-herzi-site1 as a fleet default of redbull "
        "(defaults/hosted-clusters/bmhgen/): it is on every destination of hosted-clusters,"
    )


def test_a_clusters_own_chart_folder_may_go() -> None:
    app = PlannedApp("redbull", HERZI, "bmhgen", AppSource.CLUSTER, "4.16.27")
    refuse_fleet_default(app, SUMMARY)


# ── a flavor's add-ons stay on its clusters (ADR-0075, point 9) ─────────────


async def test_an_addon_the_clusters_flavor_lists_is_refused_naming_the_flavor(
    services: Day2Services, flavors: FakeDay1Flavors, jane_user: User, gitlab: InMemoryGitLab
) -> None:
    flavors.follow(HERZI.name, "gold", "3", ["redbull/cluster-roles", "lynx/grafana"])
    redbull = (await gitlab.get_project("sigs/redbull")).id
    with pytest.raises(ChangeRefusedError) as refused:
        await services.changes.remove(HERZI.id, "redbull", "cluster-roles", jane_user)
    assert refused.value.detail == (
        "ocp4-prod-herzi-site1: the add-on redbull/cluster-roles comes from its flavor gold v3; "
        "remove it from the flavor instead"
    )
    assert refused.value.details == {
        "rule": "flavor-addon",
        "cluster": HERZI.id,
        "addon": "redbull/cluster-roles",
        "flavor": "gold",
        "version": "3",
    }
    # Asked in the name of the person who asked; nothing was opened.
    assert flavors.asked == [(HERZI.name, "jane")]
    assert await gitlab.list_merge_requests(redbull) == []


async def test_an_addon_the_flavor_does_not_list_is_the_customers_to_remove(
    services: Day2Services, flavors: FakeDay1Flavors, jane_user: User
) -> None:
    # Matched by team/name (ADR-0016): another team's chart of that name is not this one.
    flavors.follow(HERZI.name, "gold", "3", ["lynx/cluster-roles", "redbull/other"])
    result = await services.changes.remove(HERZI.id, "redbull", "cluster-roles", jane_user)
    assert result.merge_request.title == (
        "[Wingman/Day2] Remove addon redbull/cluster-roles from ocp4-prod-herzi-site1"
    )


async def test_a_flavor_day1_cannot_read_refuses_the_removal_with_its_reason(
    services: Day2Services, flavors: FakeDay1Flavors, jane_user: User
) -> None:
    flavors.unknown(HERZI.name, "gold", "3", "flavor 'gold' v3 is not in the specs repo")
    with pytest.raises(ChangeRefusedError) as refused:
        await services.changes.remove(HERZI.id, "redbull", "cluster-roles", jane_user)
    assert refused.value.details["rule"] == "flavor-unknown"
    assert refused.value.detail == (
        "ocp4-prod-herzi-site1: cannot check whether its flavor gold v3 lists "
        "redbull/cluster-roles, so it is not removed: flavor 'gold' v3 is not in the specs repo"
    )


async def test_a_day1_that_does_not_answer_refuses_the_removal(
    services: Day2Services, flavors: FakeDay1Flavors, jane_user: User
) -> None:
    flavors.unavailable = True
    with pytest.raises(Day1UnavailableError) as refused:
        await services.changes.remove(HERZI.id, "redbull", "cluster-roles", jane_user)
    assert refused.value.details == {"cluster": HERZI.name, "dependency": "day1"}


async def test_an_mce_hub_follows_no_flavor_so_day1_is_not_asked(
    services: Day2Services, flavors: FakeDay1Flavors, jane_user: User
) -> None:
    flavors.unavailable = True
    result = await services.changes.remove(PROD_MCE, "redbull", "kyverno", jane_user)
    assert result.merge_request is not None
    assert flavors.asked == []


async def test_a_hosted_cluster_day1_has_no_file_for_follows_no_flavor(jane_user: User) -> None:
    flavors = FakeDay1Flavors()
    flavors.unavailable = True
    app = PlannedApp("redbull", HERZI, "bmhgen", AppSource.CLUSTER, None)
    unknown = ClusterSummary(HERZI, None, ("redbull",), in_day1=False)
    await refuse_flavor_addon(flavors, unknown, app, jane_user)
    assert flavors.asked == []
