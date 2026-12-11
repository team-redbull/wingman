"""A day2 replica warms its cache as it starts, and keeps it warm while people use it.

ADR-0041 and its 2026-12-11 amendment: the warm-up reads every team repo and
the day1 index once; the keep-warm round reads again what every page starts
from, but only after a logged-in request; a failed round does not stop the
next; and a person's own write still shows at once while the rounds run.
"""

from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from wingman_core.domain.errors import GitUnavailableError
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day2 import main

ROUND_READS = ("list_group_projects", "access_level", "get_branch", "get_project", "list_branches")
HERZI = "ocp4-prod-herzi-site1"


def task_named(name: str) -> asyncio.Task[Any]:
    return next(t for t in asyncio.all_tasks() if t.get_name() == name)


def counting(gitlab: InMemoryGitLab, monkeypatch: pytest.MonkeyPatch) -> Counter[str]:
    """Count the GitLab reads a keep-warm round makes."""
    calls: Counter[str] = Counter()
    for name in ROUND_READS:
        method = getattr(gitlab, name)

        async def counted(*args: Any, _name: str = name, _method: Any = method, **kw: Any) -> Any:
            calls[_name] += 1
            return await _method(*args, **kw)

        monkeypatch.setattr(gitlab, name, counted)
    return calls


def rounds(app: FastAPI, outcome: str) -> float:
    value = app.state.metrics.registry.get_sample_value(
        "wingman_keep_warm_rounds_total", {"outcome": outcome}
    )
    return value or 0.0


async def eventually(check: Callable[[], bool]) -> None:
    for _ in range(1000):
        if check():
            return
        await asyncio.sleep(0.005)
    raise AssertionError("not so after 5 s")


@asynccontextmanager
async def running(app: FastAPI, monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    """The app's lifespan, with a keep-warm round due every 10 ms, once the warm-up is done."""
    monkeypatch.setattr(main, "KEEP_WARM_EVERY", 0.01)
    async with app.router.lifespan_context(app):
        await task_named("day2-warm-up")
        yield


async def test_the_warm_up_reads_each_team_repo_and_the_day1_repo_once(
    app: FastAPI, gitlab: InMemoryGitLab
) -> None:
    archives: list[int] = []
    read_archive = gitlab.read_archive

    async def counting(project_id: int, sha: str, **kwargs: Any) -> Any:
        archives.append(project_id)
        return await read_archive(project_id, sha, **kwargs)

    gitlab.read_archive = counting  # ty: ignore[invalid-assignment]
    teams = await gitlab.list_group_projects("sigs")
    async with app.router.lifespan_context(app):
        await task_named("day2-warm-up")
    assert len(archives) == len(set(archives)) == len(teams) + 1


async def test_no_round_runs_until_someone_logs_in_then_each_reads_what_pages_start_from(
    app: FastAPI,
    gitlab: InMemoryGitLab,
    jane: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = counting(gitlab, monkeypatch)
    teams = len(await gitlab.list_group_projects("sigs"))
    async with running(app, monkeypatch):
        keep = task_named("day2-keep-warm")
        calls.clear()
        assert (await anonymous.get("/api/day2/teams")).status_code == 401
        await asyncio.sleep(0.05)
        assert calls == Counter()  # nobody logged in: no round, no GitLab call
        assert rounds(app, "ok") == 0

        assert (await jane.get("/api/day2/addons")).status_code == 200  # looks the charts up
        calls.clear()
        done = rounds(app, "ok")
        await eventually(lambda: rounds(app, "ok") >= done + 2)  # one whole round, at least
        assert calls["list_group_projects"] >= 1
        assert calls["get_branch"] >= teams + 1  # every team repo's head, and day1's
        assert calls["access_level"] >= teams
        assert calls["list_branches"] >= 1  # the chart repos the add-on list looked up
    assert keep.cancelled()  # stopped with the app, no task left behind


async def test_a_failed_round_is_counted_and_the_rounds_go_on(
    app: FastAPI,
    gitlab: InMemoryGitLab,
    jane: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    list_group_projects = gitlab.list_group_projects
    down = True

    async def flaky(group: str) -> Any:
        if down:
            raise GitUnavailableError("GitLab unreachable on GET /groups: ConnectError")
        return await list_group_projects(group)

    async with running(app, monkeypatch):
        assert (await jane.get("/api/day2/teams")).status_code == 200
        monkeypatch.setattr(gitlab, "list_group_projects", flaky)
        await eventually(lambda: rounds(app, "failed") >= 2)
        down = False
        ok = rounds(app, "ok")
        await eventually(lambda: rounds(app, "ok") > ok)  # after the back-off, it goes on


async def test_a_merge_shows_at_once_while_the_rounds_run(
    app: FastAPI,
    jane: httpx.AsyncClient,
    bob: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def installed() -> set[str]:
        body = (await jane.get(f"/api/day2/clusters/{HERZI}/addons")).json()
        return {f"{item['team']}/{item['name']}" for item in body["installed"]}

    async with running(app, monkeypatch):
        assert "redbull/bmhgen" not in await installed()
        opened = await jane.post(f"/api/day2/clusters/{HERZI}/addons/redbull/bmhgen", json={})
        assert opened.status_code == 201, opened.text
        change = opened.json()
        await asyncio.sleep(0.03)  # rounds run between the write and the merge
        merged = await bob.post(
            f"/api/day2/approvals/redbull/{change['iid']}/approve", json={"sha": change["sha"]}
        )
        assert merged.status_code == 200, merged.text
        assert "redbull/bmhgen" in await installed()  # no wait for a round or the TTL
