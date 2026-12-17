"""Node types and zones with or without the hub (ADR-0072's 2026-12-02 amendment).

Live status reads the MCE's InfraEnvs (every zone confirmed, nothing inferred);
without it, or with the hub unreadable, the reads answer 200 from the day1
repo: the node types the MCE's cluster files name, spread over the site's
zones (the default zones and those the repo shows), none confirmed, and say
why the hub was not read.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from wingman_core.domain.users import User
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FakeHubApi

Auth = Callable[[User], dict[str, str]]
SITE1_A = "ocp4-prod-mce-site1-a"
SITE2_A = "ocp4-prod-mce-site2-a"
LEGACY = ["dell-r660-site1-128c-1024gb-5tb", "dell-r760-site1-64c-512gb-20tb", "hp-gen11-site1-64c"]
DEFAULT = ["DAY1_DEFAULT_ZONES"]
ZONED = "sites/site2/mces/ocp4-prod-mce-site2-a/hostedClusters/ocp4-prod-zoned-site2-a.yaml"
ZONED_FILE = "mastertag: 4.16.27-x86_64\nnodepool:\n- infraEnvName: c200-kv2-az2\n  replicas: 1\n"


def build(support: Any, gitlab: Any, identity: Any, clock: Any, **kwargs: Any) -> FastAPI:
    hub = kwargs.pop("hub", None)
    return support.build_app(
        gitlab=gitlab, hub=hub, identity=identity, day2=FakeDay2Addons(), clock=clock, **kwargs
    )


async def serve(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://day1.test") as client:
        yield client


@pytest.fixture
async def no_hub(
    support: Any, gitlab: Any, identity: Any, clock: Any
) -> AsyncIterator[httpx.AsyncClient]:
    async for client in serve(build(support, gitlab, identity, clock)):
        yield client


async def test_without_live_status_the_zones_are_the_defaults_and_those_the_repo_shows(
    no_hub: httpx.AsyncClient, support: Any, auth: Auth
) -> None:
    """site1's repo shows az1 (its seed, KV clusters, an InfraEnv); every site has az1 to az3."""
    response = await no_hub.get(f"/api/day1/mces/{SITE1_A}/zones", headers=auth(support.ALICE))
    body = response.json()
    assert response.status_code == 200
    assert (body["mce"], body["site"], body["source"], body["unread"]) == (
        SITE1_A,
        "site1",
        "day1",
        "status-off",
    )
    assert "CLUSTER_STATUS_ENABLED=false" in body["detail"]
    assert body["zones"] == [
        {
            "zone": "az1",
            "confirmed": False,
            "seen_in": [
                "seed ocp4-prod-seed-site1-az1-a",
                "KV cluster ocp4-prod-kv-site1-az1-a",
                "KV cluster ocp4-prod-kv-site1-az1-b",
                "InfraEnv r760-mtl-az1",
                *DEFAULT,
            ],
        },
        {"zone": "az2", "confirmed": False, "seen_in": DEFAULT},
        {"zone": "az3", "confirmed": False, "seen_in": DEFAULT},
    ]


async def test_without_live_status_the_node_types_are_those_the_cluster_files_name(
    no_hub: httpx.AsyncClient, support: Any, auth: Auth
) -> None:
    """Off the convention, each is its own node type in one unnamed zone, as on the hub."""
    response = await no_hub.get(f"/api/day1/mces/{SITE1_A}/node-types", headers=auth(support.ALICE))
    assert response.status_code == 200
    assert response.json() == [
        {
            "name": name,
            "zones": [
                {
                    "zone": None,
                    "infra_env": name,
                    "confirmed": False,
                    "agents": None,
                    "spares": None,
                }
            ],
            "source": "day1",
            "zone_label": False,
            "unzoned_agents": None,
        }
        for name in LEGACY
    ]


async def test_a_convention_node_type_is_spread_over_every_zone_of_the_site(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    """A file naming ``c200-kv2-az2`` gives node type c200-kv2 in az1 to az3, none confirmed."""
    await support.push(gitlab, support.DAY1, branch="main", file=ZONED, content=ZONED_FILE)
    async for client in serve(build(support, gitlab, identity, clock)):
        types = await client.get(
            f"/api/day1/mces/{SITE2_A}/node-types", headers=auth(support.ALICE)
        )
        zones = await client.get(f"/api/day1/mces/{SITE2_A}/zones", headers=auth(support.ALICE))
    assert types.json() == [
        {
            "name": "c200-kv2",
            "zones": [
                {
                    "zone": f"az{n}",
                    "infra_env": f"c200-kv2-az{n}",
                    "confirmed": False,
                    "agents": None,
                    "spares": None,
                }
                for n in (1, 2, 3)
            ],
            "source": "day1",
            "zone_label": False,
            "unzoned_agents": None,
        }
    ]
    assert [z["seen_in"] for z in zones.json()["zones"]] == [
        DEFAULT,
        ["InfraEnv c200-kv2-az2", *DEFAULT],
        DEFAULT,
    ]


async def test_an_unzoned_infra_env_is_its_node_types_row_with_no_zone_hub_or_not(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    """``c300-mtl`` (037e7a8): its node type keeps its zones, and the unzoned InfraEnv is one
    more row, first, with no zone (the user, 2026-12-17)."""
    unzoned = ZONED_FILE.replace("c200-kv2-az2", "c300-mtl")
    await support.push(gitlab, support.DAY1, branch="main", file=ZONED, content=unzoned)
    hub = FakeHubApi(infra_envs={SITE1_A: {"inventory": ["c300-mtl", "c300-mtl-az1"]}})
    alice = auth(support.ALICE)
    async for client in serve(build(support, gitlab, identity, clock, hub=hub)):
        repo = await client.get(f"/api/day1/mces/{SITE2_A}/node-types", headers=alice)
        read = await client.get(f"/api/day1/mces/{SITE1_A}/node-types", headers=alice)
        zones = await client.get(f"/api/day1/mces/{SITE1_A}/zones", headers=alice)

    def rows(response: httpx.Response) -> list[tuple[str, list[tuple[str | None, str]]]]:
        return [
            (t["name"], [(z["zone"], z["infra_env"]) for z in t["zones"]]) for t in response.json()
        ]

    assert rows(repo) == [
        ("c300-mtl", [(None, "c300-mtl"), *((f"az{n}", f"c300-mtl-az{n}") for n in (1, 2, 3))])
    ]
    assert rows(read) == [("c300-mtl", [(None, "c300-mtl"), ("az1", "c300-mtl-az1")])]
    assert [z["zone"] for z in zones.json()["zones"]] == ["az1"], "the unzoned one serves none"


async def test_without_default_zones_a_site_has_the_zones_its_repo_shows(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    app = build(support, gitlab, identity, clock, day1_default_zones="")
    async for client in serve(app):
        site1 = await client.get(f"/api/day1/mces/{SITE1_A}/zones", headers=auth(support.ALICE))
        site2 = await client.get(f"/api/day1/mces/{SITE2_A}/zones", headers=auth(support.ALICE))
    assert [z["zone"] for z in site1.json()["zones"]] == ["az1"]
    assert site2.json()["zones"] == []


async def test_an_unreadable_hub_falls_back_to_the_repo_and_says_so(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    hub = FakeHubApi(unavailable=[SITE1_A])
    async for client in serve(build(support, gitlab, identity, clock, hub=hub)):
        zones = await client.get(f"/api/day1/mces/{SITE1_A}/zones", headers=auth(support.ALICE))
        types = await client.get(
            f"/api/day1/mces/{SITE1_A}/node-types", headers=auth(support.ALICE)
        )
    body = zones.json()
    assert (body["source"], body["unread"]) == ("day1", "hub-unreadable")
    assert body["detail"].startswith("The MCE could not be read (HubUnavailable: ")
    assert [t["name"] for t in types.json()] == LEGACY
    assert {t["source"] for t in types.json()} == {"day1"}


async def test_with_the_hub_its_infra_envs_are_the_truth_and_their_zones_are_confirmed(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    """Nothing inferred is added: not the files' InfraEnvs, not the default zones."""
    hub = FakeHubApi(infra_envs={SITE1_A: {"inventory": ["c200-mtl-az2", "c200-mtl-az1"]}})
    async for client in serve(build(support, gitlab, identity, clock, hub=hub)):
        zones = await client.get(f"/api/day1/mces/{SITE1_A}/zones", headers=auth(support.ALICE))
        types = await client.get(
            f"/api/day1/mces/{SITE1_A}/node-types", headers=auth(support.ALICE)
        )
    assert zones.json() == {
        "mce": SITE1_A,
        "site": "site1",
        "source": "hub",
        "unread": None,
        "detail": None,
        "zones": [
            {"zone": "az1", "confirmed": True, "seen_in": ["InfraEnv c200-mtl-az1"]},
            {"zone": "az2", "confirmed": True, "seen_in": ["InfraEnv c200-mtl-az2"]},
        ],
        "zone_label_split": False,
    }
    assert [(t["name"], t["source"]) for t in types.json()] == [("c200-mtl", "hub")]


async def test_the_fleets_node_types_are_every_customer_mces_hub_first(
    support: Any, gitlab: Any, identity: Any, clock: Any, auth: Auth
) -> None:
    """The flavor editor's suggestions: a seed's KV node types are not a tenant's."""
    hub = FakeHubApi(infra_envs={SITE2_A: {"inventory": ["c200-mtl-az1"]}})
    async for client in serve(build(support, gitlab, identity, clock, hub=hub)):
        response = await client.get("/api/day1/node-types", headers=auth(support.ALICE))
    assert response.json() == [
        {"name": "c200-mtl", "mces": [SITE2_A], "confirmed": True},
        *({"name": name, "mces": [SITE1_A], "confirmed": False} for name in LEGACY),
    ]


@pytest.mark.parametrize(
    "path",
    [
        f"/api/day1/mces/{SITE1_A}/node-types",
        f"/api/day1/mces/{SITE1_A}/zones",
        "/api/day1/node-types",
    ],
)
async def test_node_types_are_an_admins_read(
    no_hub: httpx.AsyncClient, support: Any, auth: Auth, path: str
) -> None:
    response = await no_hub.get(path, headers=auth(support.VIEWER))
    assert (response.status_code, response.json()["code"]) == (403, "FORBIDDEN")


async def test_an_mce_the_repo_lacks_is_not_found(
    no_hub: httpx.AsyncClient, support: Any, auth: Auth
) -> None:
    response = await no_hub.get(
        "/api/day1/mces/ocp4-prod-mce-site9-a/node-types", headers=auth(support.ALICE)
    )
    assert response.status_code == 404
