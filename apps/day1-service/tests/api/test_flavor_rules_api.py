"""The flavor rules over HTTP: every broken rule is in the 422 problem's ``details.problems``."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

from wingman_core.domain.users import User

Auth = Callable[[User], dict[str, str]]


def flavor(name: str = "agent-flavor", **day1: Any) -> dict[str, Any]:
    pools = day1.get("values", {}).get("nodepools")
    if isinstance(pools, list):  # each its logical nodepool's name (ADR-0075)
        named = [{"name_suffix": f"pool{i}", **p} for i, p in enumerate(pools)]
        day1 = {**day1, "values": {**day1["values"], "nodepools": named}}
    return {
        "apiVersion": "wingman.io/v1",
        "kind": "ClusterSpec",
        "metadata": {"name": name, "version": "1.0.0"},
        "spec": {"day1": day1, "day2": {"addons": []}},
    }


def with_pools(support: Any, *configs: list[dict[str, Any]]) -> dict[str, Any]:
    body = support.create_body()
    variables = body["variables"]
    variables["nodepools"] = [
        {"infra_env": f"dell-r660-site1-pool{i}", "replicas": 2, "configs": c}
        for i, c in enumerate(configs)
    ]
    return body


async def test_the_preview_shows_the_expanded_network_config(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = with_pools(
        support, [{"name": "nm-conf", "hardware": "dell"}, {"name": "nic-ring-buffer"}]
    )
    response = await client.post(
        "/api/day1/clusters/preview", json=body, headers=auth(support.ALICE)
    )
    assert response.status_code == 200, response.text
    assert "    configs:\n      - name: nm-conf-prod-falcon-site1-dell\n" in response.json()["yaml"]


async def test_the_preview_writes_the_generic_network_config_as_plain_nm_conf(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = with_pools(
        support, [{"name": "nm-conf", "hardware": "generic"}, {"name": "nic-ring-buffer"}]
    )
    response = await client.post(
        "/api/day1/clusters/preview", json=body, headers=auth(support.ALICE)
    )
    assert response.status_code == 200, response.text
    assert (
        "    configs:\n      - name: nm-conf\n      - name: nic-ring-buffer\n"
        in (response.json()["yaml"])
    )


async def test_a_create_with_configs_that_do_not_resolve_is_a_422_listing_each(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = with_pools(
        support, [{"name": "nm-conf"}], [{"name": "nope"}, {"name": "nic-ring-buffer"}]
    )
    response = await client.post("/api/day1/clusters", json=body, headers=auth(support.ALICE))
    assert response.status_code == 422
    problem = response.json()
    assert problem["code"] == "VALIDATION_ERROR"
    assert problem["detail"] == "the cluster's inputs are not acceptable"
    assert problem["details"]["problems"] == [
        "nodepools[0].configs[0]: nm-conf needs a hardware type, one of generic, cisco, "
        "dell, dell-data",
        "nodepools[1].configs[0]: no machine config 'nope' in mc-files/",
    ]


async def test_a_flavor_with_configs_that_do_not_resolve_is_a_422(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = flavor(values={"nodepools": [{"configs": [{"name": "nm-conf", "hardware": "hp"}]}]})
    response = await client.post("/api/day1/specs", json=body, headers=auth(support.ALICE))
    assert response.status_code == 422
    assert response.json()["detail"] == "spec 'agent-flavor' cannot be saved"
    assert response.json()["details"]["problems"] == [
        "nodepools[0].configs[0]: no hardware type 'hp', one of generic, cisco, dell, dell-data"
    ]
    fixed = flavor(values={"nodepools": [{"configs": [{"name": "nm-conf", "hardware": "dell"}]}]})
    created = await client.post("/api/day1/specs", json=fixed, headers=auth(support.ALICE))
    assert created.status_code == 201, created.text


async def test_owners_must_be_numbers_on_create_and_on_flavor_save(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = support.create_body()
    body["variables"]["owner_anaf"] = "5 6"
    response = await client.post("/api/day1/clusters", json=body, headers=auth(support.ALICE))
    assert response.status_code == 422
    assert response.json()["details"]["problems"] == [
        "owner_anaf: must be a number of 1 to 10 digits, sent as a string like \"1234\" (got '5 6')"
    ]
    spec = flavor(values={"owner_mador": 7})
    saved = await client.post("/api/day1/specs", json=spec, headers=auth(support.ALICE))
    assert saved.status_code == 422
    assert saved.json()["details"]["problems"][0].startswith("owner_mador: must be a number")


async def test_a_create_that_breaks_a_lock_is_a_422(
    client: httpx.AsyncClient, auth: Auth, support: Any
) -> None:
    body = with_pools(support, [{"name": "nic-ring-buffer"}])
    body["spec_name"] = "agent-dell"
    response = await client.post("/api/day1/clusters", json=body, headers=auth(support.ALICE))
    assert response.status_code == 422
    (problem,) = response.json()["details"]["problems"]
    assert problem.startswith("nodepools[0].configs: locked by flavor agent-dell to ")
    del body["variables"]["nodepools"][0]["configs"]
    created = await client.post("/api/day1/clusters", json=body, headers=auth(support.ALICE))
    assert created.status_code == 202, created.text


async def test_a_flavor_with_a_lock_that_fixes_nothing_is_a_422_and_a_stored_one_warns(
    client: httpx.AsyncClient, auth: Auth, support: Any, gitlab: Any
) -> None:
    body = flavor(locked_paths=["owner_mador"], values={})
    response = await client.post("/api/day1/specs", json=body, headers=auth(support.ALICE))
    assert response.status_code == 422
    assert response.json()["details"]["problems"] == [
        "locked_paths: owner_mador is locked but spec.day1.values sets no value for it"
    ]
    both = flavor(locked_paths=[], immutable_paths=[])
    response = await client.post("/api/day1/specs", json=both, headers=auth(support.ALICE))
    assert response.status_code == 422
    (error,) = response.json()["details"]["errors"]  # the body's own schema: FastAPI's 422
    assert error["loc"] == ["body", "spec", "day1"]
    assert "old name of locked_paths" in error["msg"]

    await support.push(
        gitlab,
        support.SPECS,
        branch="main",
        file="specs/agent-old.yaml",
        content="metadata: {name: agent-old}\nspec:\n  day1: {immutable_paths: [cluster_name]}\n",
    )
    old = (await client.get("/api/day1/specs/agent-old", headers=auth(support.VIEWER))).json()
    assert old["spec"]["day1"]["locked_paths"] == ["cluster_name"]
    assert old["warnings"] == [
        "locked_paths: cluster_name is set for each cluster at create (its name, site, MCE and "
        "OpenShift version) and cannot be locked"
    ]
    assert old["enforced_locks"] == []  # a stored lock that breaks the rules is not enforced
