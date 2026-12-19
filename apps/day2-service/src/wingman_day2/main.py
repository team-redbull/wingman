"""The composition root: settings in, adapters built, use cases wired, app out (ADR-0001).

    uvicorn wingman_day2.main:app --port 8002

``app`` is built on first access (PEP 562), so importing this module (tests do)
reads no environment. ``WINGMAN_GIT_BACKEND=fake`` serves an in-memory GitLab
seeded from ``dev/gitlab-fixtures``, for local development and E2E; settings
refuse it in production (ADR-0009).

A replica warms its cache as it starts, and keeps it warm while people use
it: every :data:`KEEP_WARM_EVERY` seconds, if a logged-in request arrived in
the last :data:`KEEP_WARM_WHILE_USED_WITHIN`, it reads again the team list,
each repo's head and Wingman's access, and the chart repos pages looked up
(ADR-0041's 2026-12-11 amendment).

Day2 asks the day1 service one thing, what a hosted cluster's flavor lists
(ADR-0075, point 9), with a short-lived session of its own in the name of the
person who asked (:data:`SERVICE_TOKEN_TTL`).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Final

import httpx
from fastapi import Depends, FastAPI
from prometheus_client import CollectorRegistry

from wingman_core.infrastructure.cache import TtlCache
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.infrastructure.gitlab import GitLabHttpAdapter
from wingman_core.infrastructure.gitlab.http import build_client
from wingman_core.infrastructure.session_tokens import SessionTokens
from wingman_core.infrastructure.snapshots import RepoSnapshots
from wingman_core.infrastructure.warm_up import Activity, start_keep_warm, start_warm_up
from wingman_core.observability.instrumented_gitlab import InstrumentedGitLab
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock, system_clock
from wingman_core.ports.gitlab import GitLabPort
from wingman_core.settings import GitBackend
from wingman_core.web.app_factory import create_base_app, ready_once
from wingman_core.web.auth import CurrentUser
from wingman_day2.api.v1 import router
from wingman_day2.api.v1.errors import register_day2_errors
from wingman_day2.application.services import Day2Services
from wingman_day2.infrastructure.day1_service import HttpDay1Flavors
from wingman_day2.infrastructure.frozen_gitlab import FrozenGitLab
from wingman_day2.infrastructure.repositories import (
    GitLabChartRepository,
    GitLabDay1Repository,
    GitLabSigsRepository,
)
from wingman_day2.ports import Day1Service
from wingman_day2.settings import FAKE_GITLAB_URL, Config, load_config

KEEP_WARM_EVERY: Final = 45.0
"""Seconds between keep-warm rounds: within the minute, so no read on them goes cold."""
KEEP_WARM_WHILE_USED_WITHIN: Final = 30 * 60.0
"""No round once nobody has made a logged-in request for this long: an idle day2 calls nothing."""
SERVICE_TOKEN_TTL: Final = timedelta(minutes=5)
"""How long a session day2 issues to ask day1 lasts, as day1's towards day2."""


def seeded_fake(config: Config, clock: Clock) -> InMemoryGitLab:
    """An in-memory GitLab holding the fixture repos, chart URLs pointing at itself."""
    from wingman_core.testing.fixtures import (
        default_fixture_root,
        load_fixture_projects,
        seed_fake,
    )

    gitlab = InMemoryGitLab(clock=clock, base_url=FAKE_GITLAB_URL)
    root = config.runtime.fixtures_dir or default_fixture_root()
    seed_fake(gitlab, load_fixture_projects(root, substitutions={"GITLAB_URL": FAKE_GITLAB_URL}))
    return gitlab


def day1_flavors(config: Config, clock: Clock, metrics: WingmanMetrics) -> HttpDay1Flavors:
    """The day1 service at ``DAY1_SERVICE_URL``, asked in the name of the person who asked."""
    tokens = SessionTokens(
        config.auth.jwt_secret_key.get_secret_value(), ttl=SERVICE_TOKEN_TTL, clock=clock
    )
    return HttpDay1Flavors(
        base_url=str(config.day2.day1_service_url),
        token=tokens.issue,
        timeout_seconds=config.day2.day1_timeout_seconds,
        metrics=metrics,
    )


def create_app(
    config: Config | None = None,
    *,
    gitlab: GitLabPort | None = None,
    flavors: Day1Service | None = None,
    clock: Clock = system_clock,
    registry: CollectorRegistry | None = None,
) -> FastAPI:
    """The day2 service. Tests pass ``config``, ``gitlab``, ``flavors``; production, none.

    Without ``config`` it reads the environment; without ``flavors``, it asks the day1
    service at ``DAY1_SERVICE_URL`` (ADR-0075) for a cluster's flavor add-ons and,
    before each write, for the change freezes (ADR-0079).
    """
    config = config or load_config()
    metrics = WingmanMetrics(
        registry or CollectorRegistry(),
        component="day2",
        version=config.runtime.version,
        commit=config.runtime.commit,
    )
    client: httpx.AsyncClient | None = None
    if gitlab is None:
        if config.runtime.git_backend is GitBackend.FAKE or config.gitlab is None:
            gitlab = seeded_fake(config, clock)
        else:
            client = build_client(config.gitlab)
            gitlab = GitLabHttpAdapter(client)
    port = InstrumentedGitLab(gitlab, metrics)
    cache = TtlCache()
    ttl = config.day2.day2_cache_ttl_seconds
    branch = config.day2.day2_gitops_branch
    snapshots = RepoSnapshots(port, cache, ttl=ttl)
    sigs = GitLabSigsRepository(
        port, cache, snapshots, group=config.day2.day2_sigs_group_path, branch=branch, ttl=ttl
    )
    day1 = GitLabDay1Repository(
        port, cache, snapshots, project=config.day2.day1_project, branch=branch, ttl=ttl
    )
    charts = GitLabChartRepository(port, cache, base_url=config.gitlab_url, ttl=ttl)
    day1_client: HttpDay1Flavors | None = None
    if flavors is None:
        flavors = day1_client = day1_flavors(config, clock, metrics)

    async def warm_up() -> None:
        # What every day2 page reads: each team repo and the day1 index, once per commit
        teams = await sigs.teams()
        await asyncio.gather(
            day1.index(),
            *(sigs.tree(team) for team in teams),
            *(sigs.access(team) for team in teams),
        )

    async def keep_warm() -> None:
        # What every page starts from, read again before it is a minute old
        await asyncio.gather(
            sigs.refresh(),
            day1.refresh(),
            charts.refresh(looked_up_within=KEEP_WARM_WHILE_USED_WITHIN),
        )

    activity = Activity()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        tasks = (
            start_warm_up("day2", warm_up),
            start_keep_warm(
                "day2",
                keep_warm,
                activity=activity,
                every=KEEP_WARM_EVERY,
                while_used_within=KEEP_WARM_WHILE_USED_WITHIN,
                on_round=metrics.observe_keep_warm,
            ),
        )
        yield
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if client is not None:
            await client.aclose()
        if day1_client is not None:
            await day1_client.aclose()

    async def gitlab_ready() -> None:
        # The token reads the sigs group and the day1 project. Asked only until it
        # passes once (ADR-0054): a later outage is the requests' to report.
        await port.list_group_projects(config.day2.day2_sigs_group_path)
        await port.get_project(config.day2.day1_project)

    app = create_base_app(
        title="Wingman day2",
        version=config.runtime.version,
        commit=config.runtime.commit,
        api_prefix="/api/day2",
        metrics=metrics,
        session_tokens=SessionTokens(
            config.auth.jwt_secret_key.get_secret_value(),
            ttl=timedelta(hours=config.auth.jwt_expiry_hours),
            clock=clock,
        ),
        readiness={"gitlab": ready_once(gitlab_ready)},
        lifespan=lifespan,
    )
    app.state.day2 = Day2Services.build(
        gitlab=FrozenGitLab(port, flavors, clock),
        sigs=sigs,
        day1=day1,
        charts=charts,
        flavors=flavors,
        clock=clock,
        gitlab_url=config.gitlab_url,
    )
    register_day2_errors(app)

    async def note_activity(_: CurrentUser) -> None:
        # A logged-in request: someone uses day2, so the keep-warm rounds run
        activity.note()

    app.include_router(router, dependencies=[Depends(note_activity)])
    return app


_app: FastAPI | None = None


def __getattr__(name: str) -> object:
    """``app``, built from the environment on first access (``uvicorn wingman_day2.main:app``)."""
    global _app
    if name != "app":
        raise AttributeError(name)
    if _app is None:
        _app = create_app()
    return _app
