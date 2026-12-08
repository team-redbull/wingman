"""What every change of a cluster's charts shares: the chart name check and the sync note."""

from __future__ import annotations

import pytest

from wingman_day2.application.changes.plan import check_chart_name, sync_note
from wingman_day2.domain.deploy_config import LeafApplication
from wingman_day2.domain.errors import ChangeRefusedError


def _leaf(sync_policy: object) -> LeafApplication:
    return LeafApplication(
        name="redbull-ocp4-prod-herzi-site1-bmhgen-deploy",
        argo="ocp4-prod-herzi-site1",
        namespace="openshift-gitops",
        repo_url="https://gitlab.test/redbull/helm-charts/bmhgen.git",
        target_revision="HEAD",
        path="helm",
        release_name="bmhgen",
        destination="in-cluster",
        destination_namespace=None,
        sync_policy=sync_policy,
        ignore_differences=None,
    )


@pytest.mark.parametrize("chart", ["bmhgen", "cluster-roles", "a", "x9-y"])
def test_a_dns_label_is_a_chart_name(chart: str) -> None:
    assert check_chart_name(chart) == chart


@pytest.mark.parametrize("chart", ["", "BMHGen", "-roles", "roles-", "cluster_roles", "a/b"])
def test_anything_else_is_refused(chart: str) -> None:
    with pytest.raises(ChangeRefusedError) as raised:
        check_chart_name(chart)
    assert raised.value.details == {"rule": "chart-name", "chart": chart}


def test_an_auto_sync_leaf_syncs_once_merged() -> None:
    note = sync_note(_leaf({"automated": {}}))
    assert note.startswith("redbull-ocp4-prod-herzi-site1-bmhgen-deploy on ocp4-prod-herzi-site1's")
    assert "syncs automatically" in note


@pytest.mark.parametrize("sync_policy", [None, {}, {"automated": {"enabled": False}}])
def test_a_manual_sync_leaf_waits_for_someone_to_sync_it(sync_policy: object) -> None:
    note = sync_note(_leaf(sync_policy))
    assert "manual-sync: nothing is deployed until someone syncs it" in note
