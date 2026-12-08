"""Remove: a fleet default is not removed from one destination (ADR-0053)."""

from __future__ import annotations

import pytest

from wingman_day2.application.changes.remove import refuse_fleet_default
from wingman_day2.application.topology import ClusterSummary
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.errors import ChangeRefusedError
from wingman_day2.domain.platform import AppSource, PlannedApp

HERZI = ClusterRef.parse("hosted:site1:prod:ocp4-prod-mce-site1-a:ocp4-prod-herzi-site1")
SUMMARY = ClusterSummary(HERZI, "4.16.27", ("redbull",), in_day1=True)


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
