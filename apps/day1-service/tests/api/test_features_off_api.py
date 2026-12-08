"""Every feature a deployment can switch off, answering as it did when the context held ``None``.

Recorded on main at 3.79.1, before the composition root became a package: the
MCE hubs (live status, the Nodes tab), server-scan (Inventory Management, a KV
cluster's VMs), segments-manager, the orchestrator's workflows, upgrades,
Scale, the excluded Agent labels, the GitLab webhook and OpenShift OAuth all
off, and the delete-cluster workflow not built yet. A feature's 501 comes
before the route reads anything: before a missing cluster's 404 and a bad
body's 422, and before the user's 401 or 403 where the route names the feature
first.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any, Final

import httpx
import pytest
from fastapi import FastAPI
from pydantic import SecretStr

from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.fleet import load_fleet
from wingman_day1.infrastructure.fakes.upgrade import demo_upgrades
from wingman_day1.infrastructure.fakes.upgrade_script import (
    default_upgrade_file,
    load_upgrade_script,
)
from wingman_day1.integrations.server_scan.infrastructure.fake import (
    FakeServerInventory,
    default_fleet_file,
)

Auth = Callable[[User], dict[str, str]]
MISSING = "ocp4-prod-nosuch-site1"
"""No file has this name: an off feature answers 501 before it is looked up."""
MCE = "ocp4-prod-mce-site1-a"
INFRA_ENV = "dell-r660-site1-128c-1024gb-5tb"

STATUS: Final = "Live cluster status is disabled in this deployment (CLUSTER_STATUS_ENABLED=false)."
NODES: Final = (
    "Cluster nodes are not available in this deployment: they are read from the MCE, and "
    "live cluster status is off (CLUSTER_STATUS_ENABLED=false)."
)
DELETE: Final = (
    "The delete-cluster workflow is not available yet. Until it exists, deleting a cluster "
    "opens an MR that removes its file, and the cluster's network segment is not released."
)
UPGRADES: Final = (
    "Upgrades are not turned on in this deployment (DAY1_UPGRADES=false): a cluster's "
    "version changes by editing its file."
)
SCALE: Final = (
    "Scaling NodePools is off in this deployment (DAY1_SCALE_NODEPOOLS=false, or no "
    "WORKFLOWS_API_URL): a NodePool's replicas change by editing its cluster file."
)
LABELS: Final = (
    "This deployment excludes no Agent labels: DAY1_EXCLUDED_AGENT_LABELS is empty (ADR-0065)."
)
INVENTORY: Final = (
    "Inventory Management is not set up in this deployment: it counts server-scan's servers, "
    "and SERVER_SCAN_URL is empty."
)
KV_VMS: Final = (
    "A KV cluster's VMs are not available in this deployment: they are read from server-scan, "
    "and SERVER_SCAN_URL is empty."
)
NO_RUNS: Final = (
    "The workflows orchestrator is not configured (WORKFLOWS_API_URL): no add-server runs."
)

# (method, path, the 501's detail, what anonymous, a viewer and an admin get)
OFF_ROUTES: Final = [
    ("POST", "/api/day1/clusters/bulk-status", STATUS, (401, 501, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/status", STATUS, (401, 501, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/status/stream", STATUS, (401, 501, 501)),
    ("GET", f"/api/day1/mces/{MCE}/infraenvs", STATUS, (401, 403, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/nodes", NODES, (401, 403, 501)),
    ("POST", f"/api/day1/clusters/{MISSING}/nodes/srv-1/uninstall", NODES, (401, 403, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/delete-workflow", DELETE, (401, 501, 501)),
    ("POST", f"/api/day1/clusters/{MISSING}/delete-workflow", DELETE, (401, 403, 501)),
    ("GET", "/api/day1/upgrades", UPGRADES, (401, 501, 501)),
    ("POST", f"/api/day1/clusters/{MISSING}/upgrade", UPGRADES, (501, 501, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/upgrade-run", UPGRADES, (501, 501, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/upgrade-targets", UPGRADES, (501, 501, 501)),
    ("POST", f"/api/day1/clusters/{MISSING}/upgrade-run/abort", UPGRADES, (501, 501, 501)),
    (
        "POST",
        f"/api/day1/clusters/{MISSING}/upgrade-run/actions/a1/approve",
        UPGRADES,
        (501, 501, 501),
    ),
    ("GET", f"/api/day1/clusters/{MISSING}/scale", SCALE, (501, 501, 501)),
    ("POST", f"/api/day1/clusters/{MISSING}/scale", SCALE, (501, 501, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/scale-run", SCALE, (501, 501, 501)),
    ("GET", f"/api/day1/clusters/{MISSING}/excluded-agent-labels", LABELS, (501, 501, 501)),
    ("POST", f"/api/day1/clusters/{MISSING}/excluded-agent-labels", LABELS, (501, 501, 501)),
    ("GET", "/api/day1/inventory", INVENTORY, (401, 403, 501)),
    ("GET", "/api/day1/inventory/runs", INVENTORY, (401, 403, 501)),
    (
        "GET",
        f"/api/day1/inventory/mces/{MCE}/infra-envs/{INFRA_ENV}/candidates",
        INVENTORY,
        (401, 403, 501),
    ),
    (
        "POST",
        f"/api/day1/inventory/mces/{MCE}/infra-envs/{INFRA_ENV}/add-servers",
        INVENTORY,
        (401, 403, 501),
    ),
    ("GET", f"/api/day1/clusters/{MISSING}/kv-vms", KV_VMS, (401, 403, 501)),
]
OAUTH: Mapping[str, object] = {
    "dev_auth_enabled": False,
    "openshift_api_host": "api.mgmt.example.invalid:6443",
    "openshift_oauth_client_id": "wingman",
    "openshift_oauth_client_secret": "client-secret",
    "openshift_oauth_redirect_uri": "https://wingman.example.invalid/login",
}
"""OpenShift OAuth's settings, with no identity provider built from them."""


def all_off(support: Any, gitlab: InMemoryGitLab, clock: Any, **settings: object) -> FastAPI:
    """day1 with every switchable feature off: no adapter but GitLab, day2 and provision."""
    return support.build_app(
        gitlab=gitlab,
        hub=None,
        identity=None,
        day2=FakeDay2Addons(),
        clock=clock,
        gitlab_webhook_secret=SecretStr(""),
        **settings,
    )


async def call(
    app: FastAPI, method: str, path: str, headers: Mapping[str, str], body: object = None
) -> httpx.Response:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        if method == "POST" and body is None:
            body = {}
        return await client.request(method, path, headers=dict(headers), json=body)


@pytest.mark.parametrize(("method", "path", "detail", "expected"), OFF_ROUTES)
async def test_an_off_feature_answers_501_before_it_reads_the_request(
    support: Any,
    gitlab: InMemoryGitLab,
    clock: Any,
    auth: Auth,
    method: str,
    path: str,
    detail: str,
    expected: tuple[int, int, int],
) -> None:
    app = all_off(support, gitlab, clock)
    answers = [
        await call(app, method, path, headers)
        for headers in ({}, auth(support.VIEWER), auth(support.ALICE))
    ]
    assert tuple(a.status_code for a in answers) == expected
    for answer in answers:
        if answer.status_code == 501:
            assert answer.json() == {
                "type": "/problems/feature-disabled",
                "title": "Feature Disabled",
                "status": 501,
                "detail": detail,
                "instance": path,
                "code": "FEATURE_DISABLED",
                "request_id": answer.json()["request_id"],
                "details": {},
            }


async def test_without_the_orchestrator_inventory_says_it_has_no_runs(
    support: Any, gitlab: InMemoryGitLab, clock: Any, hub: Any, auth: Auth
) -> None:
    app = support.build_app(
        gitlab=gitlab,
        hub=hub,
        identity=None,
        day2=FakeDay2Addons(),
        clock=clock,
        inventory=FakeServerInventory(load_fleet(default_fleet_file())[0]),
        server_scan_url="http://server-scan-api.example:8000",
    )
    runs = await call(app, "GET", "/api/day1/inventory/runs", auth(support.ALICE))
    assert (runs.status_code, runs.json()["detail"]) == (501, NO_RUNS)


async def test_without_oauth_nobody_logs_in_through_openshift(
    support: Any, gitlab: InMemoryGitLab, clock: Any
) -> None:
    app = all_off(support, gitlab, clock, **OAUTH)
    config = await call(app, "GET", "/api/auth/config", {})
    assert config.json() == {"authorize_url": "", "dev_auth_enabled": False}
    login = await call(app, "POST", "/api/auth/callback", {}, {"code": "code-admin"})
    assert login.status_code == 401
    assert login.json()["detail"] == "OpenShift OAuth is not configured in this deployment"
    assert login.json()["code"] == "UNAUTHORIZED"


async def test_without_a_webhook_secret_the_webhook_is_not_there(
    support: Any, gitlab: InMemoryGitLab, clock: Any
) -> None:
    app = all_off(support, gitlab, clock)
    answer = await call(app, "POST", "/api/webhooks/gitlab", {"X-Gitlab-Token": ""}, {})
    assert (answer.status_code, answer.json()["detail"]) == (404, "Not found.")


async def test_without_the_platform_systems_reads_fall_back_to_the_day1_repo(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    app = all_off(support, gitlab, clock)
    admin = auth(support.ALICE)
    platforms = await call(app, "GET", "/api/day1/platforms", admin)
    assert platforms.json() == {"platforms": []}
    network = await call(app, "GET", "/api/day1/clusters/ocp4-prod-herzi-site1/network", admin)
    assert network.json() == {
        "vlan_id": 1410,
        "segment": "10.20.44.0/24",
        "epg": None,
        "ledger": None,
        "ledger_error": None,
        "problems": [],
    }
    zones = (await call(app, "GET", f"/api/day1/mces/{MCE}/zones", admin)).json()
    assert (zones["source"], zones["unread"]) == ("day1", "status-off")
    detail = await call(app, "GET", "/api/day1/clusters/ocp4-prod-herzi-site1", admin)
    assert detail.json()["segments_manager"] is None


async def test_with_upgrades_off_no_cluster_offers_one(
    support: Any, gitlab: InMemoryGitLab, clock: Any, auth: Auth
) -> None:
    """The list reads the MCEs' newer releases only while upgrades are on (ADR-0055)."""
    off = all_off(support, gitlab, clock)
    listed = (await call(off, "GET", "/api/day1/clusters", auth(support.ALICE))).json()
    assert {c["upgrade_available"] for c in listed} == {None}
    on = all_off(
        support,
        support.seeded(clock),
        clock,
        upgrade=demo_upgrades(load_upgrade_script(default_upgrade_file()), clock=clock),
        day1_upgrades=True,
        workflows_api_url="http://workflows-orchestrator-api.test:8080",
        server_scan_url="http://server-scan.test:8000",
    )
    offered = (await call(on, "GET", "/api/day1/clusters", auth(support.ALICE))).json()
    assert {c["upgrade_available"] for c in offered} - {None}, "the contrast: some are offered"
