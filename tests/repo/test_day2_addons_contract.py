"""Day1 asks day2 which add-ons a cluster has, and reads the answer (ADR-0016).

Each side is tested on its own with a stand-in for the other (day1's
``test_adapter.py`` over a mocked transport, day2's viewer-read tests). This
joins them: day1's ``HttpDay2Addons``, with the session day1 issues in
production (its ``SERVICE_USER`` and ``SERVICE_TOKEN_TTL``, the secret both
services share), against day2's app on the in-memory GitLab.

A KV cluster's add-ons are read too: day2 hides a KV cluster from a viewer
(ADR-0068), so a viewer's session left a KV cluster's flavor drift unknown
("day2 answered 404"), the bug ADR-0016's 2026-12-19 amendment fixes.
"""

from __future__ import annotations

import httpx
import pytest
from pydantic import SecretStr

from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.infrastructure.session_tokens import SessionTokens
from wingman_core.settings import AuthSettings, Environment, GitBackend, RuntimeSettings
from wingman_core.testing.fixtures import default_fixture_root, load_fixture_projects, seed_fake
from wingman_day1.composition.app import SERVICE_TOKEN_TTL, SERVICE_USER
from wingman_day1.domain.paths import ClusterRef
from wingman_day1.infrastructure.day2.adapter import HttpDay2Addons
from wingman_day2.infrastructure.fake_day1 import FakeDay1Flavors
from wingman_day2.main import create_app
from wingman_day2.settings import Config, Day2Settings

SECRET = "addons-contract-secret-" + "x" * 32
HAWK = ClusterRef("site1", "ocp4-prod-mce-site1-a", "ocp4-prod-hawk-site1")
KV = ClusterRef("site1", "ocp4-prod-seed-site1-az1-a", "ocp4-prod-kv-site1-az1-a")


def _day1_reads_day2() -> HttpDay2Addons:
    """Day1's adapter on day2's app, with the session day1 issues as itself."""
    gitlab = InMemoryGitLab()
    seed_fake(gitlab, load_fixture_projects(default_fixture_root()))
    config = Config(
        runtime=RuntimeSettings(environment=Environment.TEST, git_backend=GitBackend.FAKE),
        auth=AuthSettings(jwt_secret_key=SecretStr(SECRET)),
        day2=Day2Settings(
            day2_sigs_group_path="sigs", day1_gitlab_project_id="gitops-day1/platform-config"
        ),
        gitlab=None,
    )
    day2 = create_app(config, gitlab=gitlab, flavors=FakeDay1Flavors())
    tokens = SessionTokens(SECRET, ttl=SERVICE_TOKEN_TTL)
    return HttpDay2Addons(
        base_url="http://day2",
        token=lambda: tokens.issue(SERVICE_USER),
        timeout_seconds=5.0,
        transport=httpx.ASGITransport(app=day2),
    )


@pytest.mark.parametrize("cluster", [HAWK, KV], ids=["tenant", "kv-cluster"])
async def test_day1_reads_every_clusters_addons_with_its_own_session(cluster: ClusterRef) -> None:
    addons = _day1_reads_day2()
    try:
        installed = await addons.installed(cluster)
    finally:
        await addons.aclose()
    assert isinstance(installed, list)  # answered: no Day2UnavailableError (a 404 raised one)
