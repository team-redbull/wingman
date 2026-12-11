"""Run the day1 service against a real (local) GitLab and walk a cluster's whole life.

    uv run python scripts/dev/day1_live_e2e.py --token <local token> \
        [--sandbox-chart <dir>] [--production-chart <dir>] [--keep]

1. Creates fresh copies of ``gitops-day1/platform-config`` and
   ``wingman/cluster-specs`` (from dev/gitlab-fixtures) in the group
   ``wingman-day1-e2e``, so the shared seeded projects are never touched.
2. Starts ``uvicorn wingman_day1.main:app`` on them (``WINGMAN_GIT_BACKEND=gitlab``,
   dev login, the in-memory provision-cluster), and over HTTP: lists sites,
   MCEs and clusters; creates from ``agent-standard`` (a provision run, ADR-0042);
   pushes the file with its segment on ``provision-cluster/<stem>`` and merges
   it in GitLab, as the workflow would; edits it; checks that the requester
   cannot approve and a head CI moved is refused; approves as a second user;
   opens the delete MR and approves it.
   Then flavors v2 (ADR-0037): imports two hand-written clusters into
   ``agent-baseline`` (only the header changes), syncs one after another file
   moved (GitLab takes the older commit as the guard), and checks a sync of a
   file that moved after its preview is refused.
3. With a chart dir, renders the cluster file as the hcAppset does
   (``helm template`` with the four value layers and ``clusterName``/``site``/
   ``mce``) and checks a HostedCluster and NodePools come out.
4. Deletes the projects it created, unless ``--keep``.

Refuses any GitLab that is not local (like seed_gitlab.py).
"""

from __future__ import annotations

import argparse
import asyncio
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from urllib.parse import quote, urlparse

import httpx
import yaml
from day1_live_flows import (
    CLUSTER,
    DEV_SECRET,
    HOOK_SECRET,
    JWT_SECRET,
    MCE,
    SITE,
    check,
    flavor_flow,
    flow,
    step,
)

from wingman_core.testing.fixtures import default_fixture_root, load_fixture_projects

LOCAL_HOSTS = {"localhost", "127.0.0.1"}
GROUP = "wingman-day1-e2e"


async def make_projects(admin: httpx.AsyncClient, suffix: str) -> dict[str, str]:
    """Create fresh day1 and specs projects from the fixtures; return their paths by role."""
    group = await admin.get(f"/groups/{GROUP}")
    if group.status_code == 404:
        group = await admin.post(
            "/groups", json={"name": GROUP, "path": GROUP, "visibility": "private"}
        )
    group.raise_for_status()
    namespace_id = group.json()["id"]
    wanted = {"gitops-day1/platform-config": "day1", "wingman/cluster-specs": "specs"}
    paths: dict[str, str] = {}
    for fixture in load_fixture_projects(default_fixture_root()):
        if fixture.path_with_namespace not in wanted:
            continue
        name = f"{fixture.path_with_namespace.split('/')[1]}-{suffix}"
        created = await admin.post(
            "/projects",
            json={
                "name": name,
                "path": name,
                "namespace_id": namespace_id,
                "default_branch": "main",
            },
        )
        created.raise_for_status()
        actions = [
            {"action": "create", "file_path": p, "content": c}
            for p, c in sorted(fixture.files.items())
        ]
        commit = await admin.post(
            f"/projects/{created.json()['id']}/repository/commits",
            json={
                "branch": "main",
                "commit_message": "Seed from dev/gitlab-fixtures",
                "actions": actions,
            },
        )
        commit.raise_for_status()
        paths[wanted[fixture.path_with_namespace]] = f"{GROUP}/{name}"
        print(f"   created {GROUP}/{name}")
    return paths


async def delete_projects(admin: httpx.AsyncClient, paths: dict[str, str]) -> None:
    """Delete the projects ``make_projects`` created."""
    for path in paths.values():
        response = await admin.delete(f"/projects/{quote(path, safe='')}")
        print(f"   delete {path}: {response.status_code}")


def free_port() -> int:
    """A local port nothing listens on."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def start_service(
    url: str, token: str, paths: dict[str, str], port: int
) -> subprocess.Popen[bytes]:
    """Start day1 on ``port`` against the given projects, with dev login."""
    env = {
        **os.environ,
        "WINGMAN_ENVIRONMENT": "development",
        "WINGMAN_GIT_BACKEND": "gitlab",
        "GITLAB_URL": url,
        "GITLAB_TOKEN": token,
        "JWT_SECRET_KEY": JWT_SECRET,
        "WINGMAN_ADMIN_GROUPS": "wingman-dev-admins",
        "WINGMAN_VIEWER_GROUPS": "wingman-dev-viewers",
        "DAY1_GITLAB_PROJECT_ID": paths["day1"],
        "SPECS_GITLAB_PROJECT_ID": paths["specs"],
        "DEV_AUTH_ENABLED": "true",
        "DEV_AUTH_SECRET": DEV_SECRET,
        "GITLAB_WEBHOOK_SECRET": HOOK_SECRET,
        "DAY2_SERVICE_URL": "http://127.0.0.1:9",
    }
    return subprocess.Popen(  # noqa: S603 - fixed argv, no shell
        [
            sys.executable,
            "-m",
            "uvicorn",
            "wingman_day1.main:app",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        env=env,
    )


async def wait_ready(api: httpx.AsyncClient) -> None:
    """Wait up to 30 s for day1's readiness probe."""
    for _ in range(60):
        try:
            if (await api.get("/health/ready")).status_code == 200:
                return
        except httpx.TransportError:
            pass
        await asyncio.sleep(0.5)
    raise SystemExit("day1 did not become ready")


def helm_render(
    chart: Path,
    cluster_yaml: str,
    *,
    strip: bool,
    extra: list[str],
    values_root: Path | None = None,
) -> dict[str, int]:
    """``helm template`` with the hcAppset's layers; a missing layer is skipped, as there."""
    root = values_root or default_fixture_root() / "gitops-day1" / "platform-config"
    layers = [
        root / "sites/configValues.yaml",
        root / f"sites/{SITE}/values.yaml",
        root / f"sites/{SITE}/mces/{MCE}/values.yaml",
    ]
    with tempfile.TemporaryDirectory() as tmp:
        cluster_file = Path(tmp) / f"{CLUSTER}.yaml"
        cluster_file.write_text(cluster_yaml, encoding="utf-8")
        cluster_name = CLUSTER.removeprefix("ocp4-") if strip else CLUSTER
        argv = [
            "helm",
            "template",
            CLUSTER,
            str(chart),
            *(arg for layer in layers if layer.exists() for arg in ("-f", str(layer))),
            "-f",
            str(cluster_file),
            "--set-string",
            f"clusterName={cluster_name},site={SITE},mce={MCE}",
            *extra,
        ]
        result = subprocess.run(argv, capture_output=True, text=True, check=False)  # noqa: S603
    if result.returncode != 0:
        raise SystemExit(f"helm template failed:\n{result.stderr}")
    kinds: dict[str, int] = {}
    for doc in yaml.safe_load_all(result.stdout):
        if isinstance(doc, dict):
            kinds[doc.get("kind", "?")] = kinds.get(doc.get("kind", "?"), 0) + 1
            if doc.get("kind") == "HostedCluster":
                print(
                    f"   HostedCluster {doc['metadata']['name']} in {doc['metadata']['namespace']}"
                )
            if doc.get("kind") == "NodePool":
                print(
                    f"   NodePool {doc['metadata']['name']} replicas={doc['spec'].get('replicas')}"
                )
    return kinds


async def main() -> int:
    """Parse the arguments, run the flow and the renders, clean up."""
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--url", default=os.environ.get("GITLAB_URL", "http://localhost:8929"))
    parser.add_argument("--token", default=os.environ.get("GITLAB_TOKEN", ""))
    parser.add_argument(
        "--sandbox-chart",
        type=Path,
        action="append",
        default=[],
        help="GitHub-sandbox hostedclusters-setup chart dir to render with",
    )
    parser.add_argument(
        "--production-chart",
        type=Path,
        action="append",
        default=[],
        help="production (GitLab) hostedclusters-setup chart dir to render with",
    )
    parser.add_argument(
        "--production-values",
        type=Path,
        default=None,
        help="a platform-config checkout whose sites/ layers the production chart "
        "needs (its globals: etcd, images); defaults to the fixtures",
    )
    parser.add_argument("--keep", action="store_true", help="keep the projects it created")
    args = parser.parse_args()
    if not args.token:
        parser.error("no token: pass --token or set GITLAB_TOKEN")
    if urlparse(args.url).hostname not in LOCAL_HOSTS:
        parser.error(f"{args.url} is not a local GitLab")

    suffix = uuid.uuid4().hex[:8]
    port = free_port()
    async with httpx.AsyncClient(
        base_url=f"{args.url.rstrip('/')}/api/v4", headers={"PRIVATE-TOKEN": args.token}, timeout=60
    ) as admin:
        step(f"fresh projects in {GROUP}")
        paths = await make_projects(admin, suffix)
        service = start_service(args.url, args.token, paths, port)
        started = time.monotonic()
        try:
            async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", timeout=60) as api:
                await wait_ready(api)
                final_yaml = await flow(api, admin, paths)
                await flavor_flow(api, admin, paths)
        finally:
            service.terminate()
            service.wait(timeout=10)
            if not args.keep:
                step("clean up")
                await delete_projects(admin, paths)
    print(f"\nflow finished in {time.monotonic() - started:.1f}s")
    print("\nfinal cluster file (as merged, before the delete):\n" + final_yaml)

    charts = [(c, True) for c in args.sandbox_chart] + [(c, False) for c in args.production_chart]
    if charts and not shutil.which("helm"):
        raise SystemExit("helm is not on PATH")
    for chart, sandbox in charts:
        # The sandbox hcAppset passes the full stem as clusterName, and that chart renders the
        # HostedCluster only with hostedCluster.enabled (the lab MCE sets it in its values.yaml;
        # the prod-shaped MCE used here does not). Production strips ocp4- and always renders.
        mode = "sandbox: full stem" if sandbox else "production: ocp4- stripped"
        step(f"helm template {chart.name} ({mode})")
        extra = ["--set", "hostedCluster.enabled=true"] if sandbox else []
        values_root = None if sandbox else args.production_values
        kinds = helm_render(
            chart, final_yaml, strip=not sandbox, extra=extra, values_root=values_root
        )
        print(f"   kinds: {kinds}")
        check(kinds.get("HostedCluster") == 1, "one HostedCluster rendered")
        check(kinds.get("NodePool") == 2, "two NodePools rendered")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
