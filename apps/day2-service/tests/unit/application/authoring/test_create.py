"""Create: a new add-on's deploy config, and the note on what its MR puts in the catalog."""

from __future__ import annotations

from wingman_day2.application.authoring.create import NewAddon, catalog_note, new_deploy_config
from wingman_day2.application.authoring.plan import (
    Action,
    AuthoringPlan,
    DestinationImpact,
    Effect,
    KeyChange,
)
from wingman_day2.application.services import Day2Services
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.sync_policy import PLATFORM_DEFAULT, SyncSettings

REPO = "https://gitlab.test/redbull/helm-charts/newchart.git"
HERZI = ClusterRef.parse("hosted:site1:prod:ocp4-prod-mce-site1-a:ocp4-prod-herzi-site1")


def test_a_new_deploy_config_writes_only_the_keys_that_are_set() -> None:
    spec = NewAddon("redbull", "newchart", f"  {REPO} ", SyncSettings())
    assert new_deploy_config(spec) == {"repourl": REPO}


def test_the_defaults_are_left_out_and_the_rest_written() -> None:
    spec = NewAddon(
        "redbull",
        "newchart",
        REPO,
        PLATFORM_DEFAULT,
        target_revision="HEAD",
        path="/./",
        project_namespace="newchart",
        ignore_differences=[{"kind": "Secret", "jsonPointers": ["/data"]}],
    )
    assert new_deploy_config(spec) == {
        "repourl": REPO,
        "projectNamespace": "newchart",
        "syncPolicy": {"syncOptions": ["CreateNamespace=true"]},
        "ignoreDifferences": [{"kind": "Secret", "jsonPointers": ["/data"]}],
    }
    pinned = NewAddon(
        "redbull", "newchart", REPO, SyncSettings(), target_revision="2.0", path="/helm/"
    )
    assert new_deploy_config(pinned) == {"repourl": REPO, "targetRevision": "2.0", "path": "helm"}


async def test_the_catalog_note_says_nothing_deploys_unless_a_destination_had_the_chart(
    services: Day2Services,
) -> None:
    state = (await services.topology.load()).team("redbull")
    plan = AuthoringPlan(state, Action.CREATE, "newchart", None)
    note = catalog_note(plan, PLATFORM_DEFAULT)
    assert note == (
        "After the merge, newchart is in sigs/redbull's catalog (operators/newchart/), with "
        "manual sync and CreateNamespace=true. Nothing is deployed by the catalog itself: "
        "install it on a cluster from Wingman, or make it a fleet default."
    )
    change = KeyChange("deploy", "targetRevision", "1.0", "HEAD")
    plan.impact = [DestinationImpact(HERZI, Effect.CHANGED, "app", (change,))]
    note = catalog_note(plan, SyncSettings(auto_sync=True, prune=True))
    assert "with auto-sync with prune and no sync options. 1 destination(s) already" in note
    assert "(ocp4-prod-herzi-site1), and this change moves what they deploy" in note
