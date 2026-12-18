"""A replacement nothing uses any more is done, and retires with its old config (ADR-0077)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.users import User

Auth = Callable[[User], dict[str, str]]
URL = "/api/day1/policies"


async def listed(client: httpx.AsyncClient, auth: Auth, support: Any) -> dict[str, Any]:
    response = await client.get(URL, headers=auth(support.ALICE))
    assert response.status_code == 200, response.text
    return {p["name"]: p for p in response.json()}


async def test_a_replacement_whose_from_nothing_uses_is_done(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    found = await listed(client, auth, support)
    assert found["ring-buffer-v1"]["retirement"] == {
        "done": True,
        "files": ["mc-files/nic-ring-buffer-v1.bu"],
    }
    assert found["chrony-to-ntp"]["retirement"] == {
        "done": False,
        "files": ["mc-files/workers-chrony-configuration.bu"],
    }
    network = found["generic-network"]["retirement"]
    assert network["done"] is False
    assert network["files"] == [
        f"mc-files/templates/nm-conf-template-{hw}.bu" for hw in ("cisco", "dell", "dell-data")
    ]
    assert found["max-nodes-per-cluster"]["retirement"] is None, "a limit retires nothing"
    one = await client.get(f"{URL}/ring-buffer-v1", headers=auth(support.ALICE))
    assert one.json()["retirement"]["done"] is True


async def test_retire_opens_one_mr_deleting_the_old_config_and_the_policy(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    commit = (await listed(client, auth, support))["ring-buffer-v1"]["last_commit_id"]
    response = await client.post(
        f"{URL}/ring-buffer-v1/retire", json={"last_commit_id": commit}, headers=alice
    )
    assert response.status_code == 201, response.text
    mr = response.json()
    assert mr["title"] == "[Wingman/Day1] Delete policy ring-buffer-v1"
    detail = (await client.get(f"/api/day1/approvals/{mr['iid']}", headers=alice)).json()
    assert sorted((d["old_path"], d["deleted_file"]) for d in detail["diffs"]) == [
        ("mc-files/nic-ring-buffer-v1.bu", True),
        ("policies/ring-buffer-v1.yaml", True),
    ]
    again = await client.post(f"{URL}/ring-buffer-v1/retire", json={}, headers=alice)
    assert again.status_code == 409 and again.json()["code"] == "ALREADY_EXISTS"


async def test_a_replacement_still_used_or_a_limit_is_not_retired(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    alice = auth(support.ALICE)
    used = await client.post(f"{URL}/chrony-to-ntp/retire", json={}, headers=alice)
    assert used.status_code == 409, used.text
    assert used.json()["code"] == "CONFIG_IN_USE"
    assert any("cluster ocp4-prod-lark-site1" in p for p in used.json()["details"]["problems"])
    limit = await client.post(f"{URL}/max-nodes-per-cluster/retire", json={}, headers=alice)
    assert limit.status_code == 422, limit.text
    missing = await client.post(f"{URL}/nowhere/retire", json={}, headers=alice)
    assert missing.status_code == 404
    viewer = await client.post(
        f"{URL}/ring-buffer-v1/retire", json={}, headers=auth(support.VIEWER)
    )
    assert viewer.status_code == 403
