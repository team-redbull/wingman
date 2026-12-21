"""The day1 FastAPI app: settings, adapters and context, built in that order.

``create_app`` takes ready-made settings and adapters, which is how the tests
build the whole service on the in-memory GitLab and the fakes; without them it
reads the environment and builds the real adapters (``adapters.py``).
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Final

from fastapi import FastAPI
from prometheus_client import CollectorRegistry

from wingman_core.domain.users import Role, User
from wingman_core.infrastructure.cache import TtlCache
from wingman_core.infrastructure.session_tokens import SessionTokens
from wingman_core.infrastructure.warm_up import start_warm_up
from wingman_core.observability.metrics import WingmanMetrics
from wingman_core.ports.clock import Clock, system_clock
from wingman_core.settings import AuthSettings, RuntimeSettings, project_ref
from wingman_core.web.app_factory import create_base_app, ready_once
from wingman_day1.api.deps import Day1Context
from wingman_day1.api.errors import register_day1_error_handlers
from wingman_day1.api.v1.network_export import router as export_router
from wingman_day1.api.v1.routers import ROUTERS
from wingman_day1.composition.adapters import Adapters, build_adapters
from wingman_day1.composition.context import build_context
from wingman_day1.composition.networks import start_imports
from wingman_day1.network_settings import NetworkSettings
from wingman_day1.settings import Day1Settings, check_runtime

SERVICE = "day1"
SERVICE_USER: Final = User(username="system:wingman-day1", role=Role.ADMIN)
"""Who day1 is when it asks day2 for installed addons (a short-lived admin session).

An admin, as day2's own session towards day1 is: drift is computed once for
every cluster and each route filters it per caller (``seen``, ``shown``). A
viewer's session is never told of a KV cluster (ADR-0068), so its flavor drift
stayed unknown (ADR-0016's 2026-12-19 amendment).
"""
SERVICE_TOKEN_TTL: Final = timedelta(minutes=5)


def create_app(
    *,
    settings: Day1Settings | None = None,
    auth: AuthSettings | None = None,
    runtime: RuntimeSettings | None = None,
    adapters: Adapters | None = None,
    clock: Clock = system_clock,
    network: NetworkSettings | None = None,
) -> FastAPI:
    """The day1 FastAPI app. Settings default to the environment; adapters to the real ones."""
    settings = settings or Day1Settings()
    network = network or NetworkSettings()
    auth = auth or AuthSettings()
    runtime = runtime or RuntimeSettings()
    check_runtime(settings, runtime)
    metrics = WingmanMetrics(
        CollectorRegistry(), component=SERVICE, version=runtime.version, commit=runtime.commit
    )
    secret = auth.jwt_secret_key.get_secret_value()
    session_tokens = SessionTokens(secret, ttl=timedelta(hours=auth.jwt_expiry_hours), clock=clock)
    service_tokens = SessionTokens(secret, ttl=SERVICE_TOKEN_TTL, clock=clock)
    adapters = adapters or build_adapters(
        settings,
        runtime,
        metrics=metrics,
        service_token=lambda: service_tokens.issue(SERVICE_USER),
        installs_token=service_tokens.issue,
        clock=clock,
    )
    context = build_context(
        settings=settings,
        auth=auth,
        adapters=adapters,
        session_tokens=session_tokens,
        cache=TtlCache(),
        clock=clock,
        metrics=metrics,
        network=network,
    )

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        warm = start_warm_up("day1", lambda: warm_up(context))
        imports = start_imports(context.networks, every=network.network_import_interval_seconds)
        yield
        warm.cancel()
        if imports is not None:
            imports.cancel()
        await context.rollouts.close()
        for close in adapters.closers:
            await close()

    gitlab = adapters.gitlab
    day1_project = project_ref(settings.day1_gitlab_project_id)
    specs_project = project_ref(settings.specs_gitlab_project_id)

    async def gitlab_ready() -> None:
        # Both projects: a wrong SPECS_GITLAB_PROJECT_ID (or a token without
        # access, which GitLab answers 404) must not look like an empty specs list.
        # Asked only until it passes once (ADR-0054): a later outage is the
        # requests' to report, so it does not take every pod out of the Service.
        await gitlab.get_project(day1_project)
        await gitlab.get_project(specs_project)

    app = create_base_app(
        title="Wingman day1",
        version=runtime.version,
        commit=runtime.commit,
        api_prefix="/api/day1",
        metrics=metrics,
        session_tokens=session_tokens,
        readiness={"gitlab": ready_once(gitlab_ready)},
        lifespan=lifespan,
    )
    app.state.day1 = context
    register_day1_error_handlers(app)
    for router in ROUTERS:
        app.include_router(router)
    if network.network_export_enabled:
        # Outside the login gate, like /metrics: the bridge is a scraper (ADR-0081)
        app.include_router(export_router)
    return app


async def warm_up(context: Day1Context) -> None:
    """What a new replica's first page reads: the cluster list, every last change, the flavors."""
    await asyncio.gather(context.clusters.clusters(), context.specs.entries())
