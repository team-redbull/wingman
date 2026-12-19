"""Time day1's live status for every cluster, and its main reads, on a generated day1 repo.

The whole day1 service runs in-process on the in-memory GitLab, seeded from
``dev/gitlab-fixtures`` plus ``--clusters`` generated cluster files (each a
distinct text, every other one following a flavor, over six MCEs on two
sites). The MCE hub is the fake, answering at once, so the times are
Wingman's own work. Each line says the wall time, the CPU time, how many
times the day1 tree was listed (each listing walks every file of the repo)
and how many file histories GitLab was asked (``list_commits``, one GitLab
call each). ADR-0041's 2026-12-19 amendment has the numbers before and after
bulk status found every cluster in one listing.

- ``bulk-status cold``: a new pod's first ``POST /clusters/bulk-status`` for
  every cluster, without the warm-up (a request holds at most 500);
- ``bulk-status warm``: the same again;
- ``bulk-status viewer``: a viewer's, which names each cluster without its MCE;
- then, after the start-up warm-up, each main read once, and again.

``--latency`` makes every GitLab call wait that long first (0 by default).
Nothing here talks to a network.

    uv run python scripts/dev/bench_day1_status.py --clusters 200
"""

from __future__ import annotations

import argparse
import asyncio
import time
from collections import Counter
from typing import Any

import httpx
from fastapi import FastAPI
from pydantic import SecretStr

from wingman_core.domain.git import FileChange, RepoPath
from wingman_core.domain.users import Role, User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.settings import AuthSettings, Environment, GitBackend, RuntimeSettings
from wingman_core.testing.fixtures import default_fixture_root, load_fixture_projects, seed_fake
from wingman_day1.composition.adapters import Adapters
from wingman_day1.composition.app import create_app, warm_up
from wingman_day1.domain.mce_capacity import NodeObservation
from wingman_day1.domain.status import Condition, HostedClusterObservation
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.hub import FakeHubApi
from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow
from wingman_day1.infrastructure.repositories import CachedRepository
from wingman_day1.settings import Day1Settings

DAY1 = "gitops-day1/platform-config"
TEMPLATE = "sites/site1/mces/ocp4-prod-mce-site1-a/hostedClusters/ocp4-prod-lark-site1.yaml"
MCES = (
    ("site1", "ocp4-prod-mce-site1-a"),
    ("site1", "ocp4-prod-mce-site1-b"),
    ("site1", "ocp4-prod-mce-site1-c"),
    ("site2", "ocp4-prod-mce-site2-a"),
    ("site1", "ocp4-prep-mce-site1-a"),
    ("site2", "ocp4-prep-mce-site2-a"),
)
FLAVOR = "agent-standard"
FLAVOR_HEADER = f'# specName: "{FLAVOR}"\n# specVersion: "1.0.0"\n'
"""Every other generated cluster follows a flavor, so drift and rollouts have work."""
MAX_PER_REQUEST = 500
HEALTHY = (Condition("Available", "True"), Condition("Degraded", "False"))
ROOMY = tuple(NodeObservation(f"worker-{i}", True, False, i == 0, 250) for i in range(3))


class Counted:
    """A fake (GitLab), counting each public call and waiting ``latency`` first."""

    def __init__(self, inner: object, latency: float) -> None:
        """Wrap ``inner``."""
        self._inner = inner
        self._latency = latency
        self.calls: Counter[str] = Counter()

    def __getattr__(self, name: str) -> Any:
        """``inner``'s attribute; a public method is counted and waits."""
        target = getattr(self._inner, name)
        if not callable(target) or name.startswith("_"):
            return target

        async def call(*args: Any, **kwargs: Any) -> Any:
            self.calls[name] += 1
            if self._latency:
                await asyncio.sleep(self._latency)
            return await target(*args, **kwargs)

        return call


TREES: Counter[str] = Counter()
"""Listings of each repository's tree, by its key (``day1``, ``specs``)."""


def count_trees() -> None:
    """Count ``CachedRepository.tree``: each call walks every file of the repository."""
    listing = CachedRepository.tree

    async def counted(self: CachedRepository, path: RepoPath, *, recursive: bool = False) -> Any:
        TREES[self.key] += 1
        return await listing(self, path, recursive=recursive)

    setattr(CachedRepository, "tree", counted)  # noqa: B010 - the bench's counter


def cluster_names(count: int) -> list[tuple[str, str, str]]:
    """``(site, mce, name)`` of each generated cluster, on the naming convention."""
    found = []
    for i in range(count):
        site, mce = MCES[i % len(MCES)]
        env = mce.split("-")[1]
        found.append((site, mce, f"ocp4-{env}-b{i:04d}-{site}"))
    return found


async def seed(clusters: list[tuple[str, str, str]]) -> InMemoryGitLab:
    """The fixture repos plus a distinct copy of one production-shaped file per cluster."""
    gitlab = InMemoryGitLab()
    seed_fake(gitlab, load_fixture_projects(default_fixture_root()))
    pid = (await gitlab.get_project(DAY1)).id
    template = (await gitlab.read_file(pid, RepoPath(TEMPLATE), "main")).content
    changes = [
        FileChange.create(
            RepoPath(f"sites/{site}/mces/{mce}/hostedClusters/{name}.yaml"),
            (FLAVOR_HEADER if i % 2 == 0 else "")
            + template.replace("vlanId: 1412", f"vlanId: {2000 + i}").replace(
                "10.20.46.0", f"10.{30 + i // 250}.{i % 250}.0"
            ),
        )
        for i, (site, mce, name) in enumerate(clusters)
    ]
    await gitlab.commit(pid, branch="main", message="generated", changes=changes)
    return gitlab


def hub_for(clusters: list[tuple[str, str, str]]) -> FakeHubApi:
    """Every cluster's HostedCluster healthy on its MCE, and room on every hub."""
    hosted: dict[str, list[HostedClusterObservation]] = {mce: [] for _, mce in MCES}
    for _, mce, name in clusters:
        stem = name.removeprefix("ocp4-")
        hosted[mce].append(HostedClusterObservation(name, f"hcp-{stem}", None, "4.18.22", HEALTHY))
    mces = [mce for _, mce in MCES]
    return FakeHubApi(
        hosted_clusters=hosted,
        infra_envs={mce: {"inventory": ["dell-r660-site1-128c-1024gb-5tb"]} for mce in mces},
        nodes=dict.fromkeys(mces, ROOMY),
        pods={mce: {"worker-0": 100} for mce in mces},
        free_of_any_type=dict.fromkeys(mces, 8),
    )


def new_app(gitlab: Counted, hub: FakeHubApi) -> FastAPI:
    """A new day1 pod on ``gitlab``: its caches empty."""
    return create_app(
        settings=Day1Settings(
            day1_gitlab_project_id=DAY1,
            specs_gitlab_project_id="wingman/cluster-specs",
            day1_cache_ttl_seconds=60.0,
            cluster_status_enabled=True,
            dev_auth_enabled=True,
            dev_auth_secret=SecretStr("bench-dev-secret-of-at-least-32-characters"),
        ),
        auth=AuthSettings(
            jwt_secret_key=SecretStr("bench-jwt-secret-of-at-least-32-characters"),
            wingman_admin_groups="admins",
            wingman_viewer_groups="viewers",
        ),
        runtime=RuntimeSettings(environment=Environment.TEST, git_backend=GitBackend.FAKE),
        adapters=Adapters(
            gitlab=gitlab,  # ty: ignore[invalid-argument-type]
            day2=FakeDay2Addons({}),
            provision=FakeProvisionWorkflow(),
            hub=hub,
        ),
    )


ADMIN = User("bench", Role.ADMIN, groups=("admins",))
VIEWER = User("viewer", Role.VIEWER, groups=("viewers",))


def client_of(app: FastAPI, user: User = ADMIN) -> httpx.AsyncClient:
    """``user``'s HTTP client to ``app``."""
    token = app.state.session_tokens.issue(user)
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://day1",
        headers={"Authorization": f"Bearer {token}"},
    )


async def timed(label: str, gitlab: Counted, load: Any) -> None:
    """Run ``load`` and print its wall and CPU time, tree listings and history lookups."""
    gitlab.calls.clear()
    TREES.clear()
    wall, cpu = time.perf_counter(), time.process_time()
    answers = await load()
    wall, cpu = time.perf_counter() - wall, time.process_time() - cpu
    failed = [f"{a.request.url.path} {a.status_code}" for a in answers if a.status_code != 200]
    if failed:
        raise SystemExit(f"{label}: {failed}")
    size = sum(len(a.content) for a in answers) // 1024
    print(
        f"{label:<34} {wall:7.3f}s wall {cpu:7.3f}s cpu {TREES['day1']:5d} trees "
        f"{gitlab.calls['list_commits']:5d} histories {size:5d} KiB"
    )


async def main() -> None:
    """Bulk status cold and warm, then each main read once and again."""
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--clusters", type=int, default=200)
    parser.add_argument("--latency", type=float, default=0.0, help="seconds per GitLab call")
    args = parser.parse_args()
    count_trees()
    clusters = cluster_names(args.clusters)
    gitlab = Counted(await seed(clusters), args.latency)
    hub = hub_for(clusters)
    print(f"{args.clusters} clusters, {args.latency}s per GitLab call")

    app = new_app(gitlab, hub)
    for label, user in (("cold", ADMIN), ("warm", ADMIN), ("viewer", VIEWER)):
        # An admin's page names each cluster's MCE; a viewer's names the cluster alone
        asked = [{"name": n, "mce": m} if user.is_admin else {"name": n} for _, m, n in clusters]
        chunks = [asked[i : i + MAX_PER_REQUEST] for i in range(0, len(asked), MAX_PER_REQUEST)]
        async with client_of(app, user) as client:

            async def bulk(
                client: httpx.AsyncClient = client, chunks: list[Any] = chunks
            ) -> list[httpx.Response]:
                route = "/api/day1/clusters/bulk-status"
                posts = (client.post(route, json={"clusters": c}) for c in chunks)
                return await asyncio.gather(*posts)

            await timed(f"bulk-status {label}", gitlab, bulk)

    app = new_app(gitlab, hub)
    await warm_up(app.state.day1)
    site, mce, name = clusters[0]
    pages = {
        "clusters": "/api/day1/clusters",
        "cluster detail": f"/api/day1/clusters/{name}",
        "drift-summary": "/api/day1/clusters/drift-summary",
        "configs": "/api/day1/configs",
        "policies": "/api/day1/policies",
        "node-types": f"/api/day1/mces/{mce}/node-types",
        "zones": f"/api/day1/mces/{mce}/zones",
        "placement": f"/api/day1/placement?site={site}&env=prod&version=4.18.22",
        "cluster status": f"/api/day1/clusters/{name}/status?mce={mce}",
        "flavor clusters": f"/api/day1/specs/{FLAVOR}/clusters",
        "flavor drift": f"/api/day1/specs/{FLAVOR}/drift",
        "rollout": f"/api/day1/specs/{FLAVOR}/rollout",
        "approvals": "/api/day1/approvals",
    }
    async with client_of(app) as client:
        for again in ("", " again"):
            for label, page in pages.items():

                async def load(page: str = page) -> list[httpx.Response]:
                    return [await client.get(page)]

                await timed(f"{label}{again}", gitlab, load)


if __name__ == "__main__":
    asyncio.run(main())
