"""Day2 asks day1 what a cluster's flavor lists and the change freezes, and reads the answers.

ADR-0075, point 9, and ADR-0079.

Each side is tested on its own with a stand-in for the other (day1's
``test_flavor_addons_api.py``, day2's ``test_day1_service.py`` over a mocked
transport). This joins them: day2's ``HttpDay1Flavors``, with a session day2
issues as it does in production (the secret both services share, day2's
``SERVICE_TOKEN_TTL``), against day1's app on the in-memory GitLab, so a
change to day1's answer, its route or the session it accepts fails here.
"""

from __future__ import annotations

import httpx
from pydantic import SecretStr

from wingman_core.domain.git import FileChange, RepoPath
from wingman_core.domain.users import Role, User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.infrastructure.session_tokens import SessionTokens
from wingman_core.settings import AuthSettings, Environment, GitBackend, RuntimeSettings
from wingman_core.testing.fixtures import default_fixture_root, load_fixture_projects, seed_fake
from wingman_day1.composition.adapters import Adapters
from wingman_day1.composition.app import create_app as create_day1
from wingman_day1.infrastructure.fakes.day2 import FakeDay2Addons
from wingman_day1.infrastructure.fakes.provision import FakeProvisionWorkflow
from wingman_day1.settings import Day1Settings
from wingman_day2.domain.clusters import ClusterRef
from wingman_day2.domain.flavors import FlavorAddons
from wingman_day2.infrastructure.day1_service import HttpDay1Flavors
from wingman_day2.main import SERVICE_TOKEN_TTL

SECRET = "flavor-contract-secret-" + "x" * 32
MCE = "ocp4-prod-mce-site1-a"
LARK = ClusterRef.hosted("site1", "prod", MCE, "ocp4-prod-lark-site1")
HERZI = ClusterRef.hosted("site1", "prod", MCE, "ocp4-prod-herzi-site1")


async def _day1(gitlab: InMemoryGitLab) -> httpx.AsyncBaseTransport:
    """Day1's app on ``gitlab``, as a transport day2's adapter can call."""
    app = create_day1(
        settings=Day1Settings.model_construct(
            day1_gitlab_project_id="gitops-day1/platform-config",
            specs_gitlab_project_id="wingman/cluster-specs",
        ),
        auth=AuthSettings.model_construct(jwt_secret_key=SecretStr(SECRET)),
        runtime=RuntimeSettings.model_construct(
            environment=Environment.TEST, git_backend=GitBackend.FAKE
        ),
        adapters=Adapters(gitlab=gitlab, day2=FakeDay2Addons(), provision=FakeProvisionWorkflow()),
    )
    return httpx.ASGITransport(app=app)


async def test_day2_reads_what_day1_answers_with_the_session_day2_issues() -> None:
    gitlab = InMemoryGitLab()
    seed_fake(gitlab, load_fixture_projects(default_fixture_root()))
    project = (await gitlab.get_project("gitops-day1/platform-config")).id
    path = RepoPath(f"sites/site1/mces/{MCE}/hostedClusters/{LARK.name}.yaml")
    current = await gitlab.read_file(project, path, "main")
    header = '# specName: "agent-baseline"\n# specVersion: "1.0.0"\n'
    await gitlab.commit(
        project,
        branch="main",
        message="lark follows agent-baseline",
        changes=[FileChange.update(path, header + current.content, last_commit_id=None)],
    )
    tokens = SessionTokens(SECRET, ttl=SERVICE_TOKEN_TTL)
    day1 = HttpDay1Flavors(
        base_url="http://wingman-day1:8001", token=tokens.issue, transport=await _day1(gitlab)
    )
    jane = User("jane", Role.ADMIN)

    lark = await day1.flavor_addons(LARK, as_user=jane)
    herzi = await day1.flavor_addons(HERZI, as_user=jane)
    await day1.aclose()

    assert lark == FlavorAddons(
        LARK.name, "agent-baseline", "1.0.0", frozenset({("redbull", "cluster-roles")})
    )
    assert lark.lists("redbull", "cluster-roles")
    assert herzi == FlavorAddons(HERZI.name)


async def test_day2_reads_day1_s_freezes_with_the_session_day2_issues() -> None:
    gitlab = InMemoryGitLab()
    seed_fake(gitlab, load_fixture_projects(default_fixture_root()))
    tokens = SessionTokens(SECRET, ttl=SERVICE_TOKEN_TTL)
    day1 = HttpDay1Flavors(
        base_url="http://wingman-day1:8001", token=tokens.issue, transport=await _day1(gitlab)
    )
    found = {f.name: f for f in await day1.freezes()}
    await day1.aclose()
    assert set(found) == {"freeze-holidays", "freeze-site2-incident"}
    assert found["freeze-site2-incident"].sites == ("site2",)
    assert found["freeze-holidays"].whole_platform
