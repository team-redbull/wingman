"""New machine config over HTTP: its live check and its MR (ADR-0077's 2026-12-18 amendment)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.users import User

Auth = Callable[[User], dict[str, str]]
URL = "/api/day1/configs"
STARTER = """variant: openshift
version: {OPENSHIFT_VERSION}
metadata:
  name: 99-worker-sctp
  labels:
    machineconfiguration.openshift.io/role: worker
"""


def body(name: str = "worker-sctp", butane: str = STARTER) -> dict[str, str]:
    return {"name": name, "butane": butane}


async def test_the_preview_checks_each_rule_and_writes_nothing(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    good = (await client.post(f"{URL}/preview", json=body(), headers=alice)).json()
    assert good == {
        "path": "mc-files/worker-sctp.bu",
        "name_problems": [],
        "taken": None,
        "checks": [
            {"rule": rule, "ok": True, "detail": None}
            for rule in ("yaml", "variant", "metadata-name", "version")
        ],
    }
    numbered = STARTER.replace("{OPENSHIFT_VERSION}", "4.18")
    bad = (await client.post(f"{URL}/preview", json=body(butane=numbered), headers=alice)).json()
    assert [(c["rule"], c["ok"]) for c in bad["checks"]][-1] == ("version", False)
    assert bad["checks"][-1]["detail"].startswith("version is 4.18: it must be exactly")
    taken = (
        await client.post(f"{URL}/preview", json=body("nic-ring-buffer"), headers=alice)
    ).json()
    assert taken["taken"] == "mc-files/nic-ring-buffer.bu"
    named = (await client.post(f"{URL}/preview", json=body("x-dell"), headers=alice)).json()
    assert (named["path"], named["taken"]) == (None, None)
    assert "ends in -dell" in named["name_problems"][0]
    assert (await client.get("/api/day1/approvals", headers=alice)).json() == []


async def test_saving_opens_an_mr_another_admin_approves_and_the_config_is_listed_new(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    created = await client.post(URL, json=body(), headers=alice)
    assert created.status_code == 201, created.text
    mr = created.json()
    assert mr["title"] == "[Wingman/Day1] Create config mc-files/worker-sctp.bu"
    assert {"wingman", "day1", "create"} <= set(mr["labels"])
    detail = (await client.get(f"/api/day1/approvals/{mr['iid']}", headers=alice)).json()
    [diff] = detail["diffs"]
    assert (diff["new_path"], diff["new_file"]) == ("mc-files/worker-sctp.bu", True)
    assert "+version: {OPENSHIFT_VERSION}" in diff["diff"]

    again = await client.post(URL, json=body(), headers=alice)
    assert again.status_code == 409, "an open MR already adds it"
    assert "already adds it" in again.json()["detail"]

    own = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve", json={"sha": detail["mr"]["sha"]}, headers=alice
    )
    assert own.status_code == 403, "nobody approves their own config"
    approved = await client.post(
        f"/api/day1/approvals/{mr['iid']}/approve",
        json={"sha": detail["mr"]["sha"]},
        headers=auth(support.BOB),
    )
    assert approved.status_code == 200, approved.text
    rows = {c["path"]: c for c in (await client.get(URL, headers=alice)).json()["configs"]}
    new = rows["mc-files/worker-sctp.bu"]
    assert (new["state"], new["kind"], new["name"]) == ("unused", "machine-config", "worker-sctp")
    assert new["last_change"]["at"].endswith("Z")
    taken = await client.post(URL, json=body(), headers=alice)
    assert taken.status_code == 409 and "already has it" in taken.json()["detail"]


async def test_a_config_that_breaks_a_rule_is_a_422_listing_each(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    butane = STARTER.replace("{OPENSHIFT_VERSION}", "4.18.0").replace("openshift", "fcos", 1)
    response = await client.post(URL, json=body("Bad_Name", butane), headers=auth(support.ALICE))
    assert response.status_code == 422, response.text
    problem = response.json()
    assert problem["code"] == "VALIDATION_ERROR"
    problems = problem["details"]["problems"]
    assert len(problems) == 3
    assert "is not a config name" in problems[0]
    assert problems[1] == "variant is 'fcos': it must be openshift"
    assert problems[2].startswith("version is '4.18.0': it must be exactly {OPENSHIFT_VERSION}")


async def test_a_viewer_neither_checks_nor_saves_a_config(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    viewer = auth(support.VIEWER)
    assert (await client.post(f"{URL}/preview", json=body(), headers=viewer)).status_code == 403
    assert (await client.post(URL, json=body(), headers=viewer)).status_code == 403


async def test_a_review_edit_of_a_new_config_keeps_its_rules(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    mr = (await client.post(URL, json=body(), headers=auth(support.ALICE))).json()
    path = "mc-files/worker-sctp.bu"
    edited = STARTER.replace("{OPENSHIFT_VERSION}", "4.18.0")
    refused = await client.put(
        f"/api/day1/approvals/{mr['iid']}",
        json={"files": [{"path": path, "content": edited}]},
        headers=auth(support.BOB),
    )
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["problems"][0].startswith("version is '4.18.0'")
    kept = await client.put(
        f"/api/day1/approvals/{mr['iid']}",
        json={"files": [{"path": path, "content": STARTER + "storage: {}\n"}]},
        headers=auth(support.BOB),
    )
    assert kept.status_code == 200, kept.text
