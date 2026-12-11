"""Time day2's add-on pages, and count their GitLab calls.

The whole day2 service runs in-process on the in-memory GitLab, seeded from
``dev/gitlab-fixtures`` (four team repos, the day1 repo, the chart repos).
Every GitLab call waits ``--latency`` seconds first, so a page's time follows
the calls it waits on. Its ``calls`` are every call made while it loaded,
the background refreshes it started included.

Time runs 7.5 times faster than in a deployment, so a run takes about a
minute: the TTL (15 s) is 2 s, the minute a value may be answered stale
(``MAX_AGE``) 8 s, a keep-warm round (every 45 s) every 6 s, and a chart
repo's details are kept 16 s instead of 10 minutes (shortened more than the
rest to keep the run short; what counts is that they outlast the minute).

Each page has a visitor of its own (an app and a cache of its own, on the
one GitLab), so no page warms another's reads. The visitors start 3 s apart
and load one at a time, so no load shares the CPU with another:

- ``list``: the add-ons page (``/addons``, ``/fleet-defaults`` and ``/teams``);
- ``detail``: one add-on's page;
- ``preview``: Edit add-on, then Save: the dry run;
- ``save``: the same Save, opening the MR, after an untimed preview (a
  write: always GitLab's own answer).

Each visitor goes through the cases in order:

- ``cold``: a new pod's first load, without the warm-up (no save);
- ``warm``: again at once;
- ``expired``: past the TTL, within the minute;
- ``idle``: after a quiet minute with nobody using day2, so no keep-warm
  round ran; a chart repo's details are within their 10 minutes;
- ``idle-long``: the same, past those 10 minutes;
- ``visit``: someone uses day2 (a new app, with its warm-up);
- ``quiet``: a quiet minute later, the keep-warm rounds having run.

``--before`` turns ADR-0041's 2026-12-11 amendment off (no keep-warm round,
a chart repo's details kept a minute like the rest), for the numbers before
it. Nothing here talks to a network.

    uv run python scripts/dev/bench_day2_reads.py --latency 0.2
    uv run python scripts/dev/bench_day2_reads.py --latency 0.2 --before
"""

from __future__ import annotations

import argparse
import asyncio
import time
from collections import Counter
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from functools import partial
from typing import Any

import httpx
from pydantic import SecretStr

from wingman_core.domain.users import Role, User
from wingman_core.infrastructure import cache
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_core.settings import AuthSettings, Environment, GitBackend, RuntimeSettings
from wingman_core.testing.fixtures import default_fixture_root, load_fixture_projects, seed_fake
from wingman_day2 import main as day2_main
from wingman_day2.infrastructure import repositories
from wingman_day2.settings import FAKE_GITLAB_URL, Config, Day2Settings

SCALE = 7.5
"""How many times faster than in a deployment the bench's time runs."""
TTL = 15 / SCALE
MAX_AGE = 60 / SCALE
KEEP_WARM_EVERY = 45 / SCALE
CHART_MAX_AGE = 2 * MAX_AGE
TEAM, ADDON = "redbull", "cluster-roles"
LIST = ("/api/day2/addons", "/api/day2/fleet-defaults", "/api/day2/teams")
DETAIL = f"/api/day2/teams/{TEAM}/addons/{ADDON}"
EDIT = f"/api/day2/addons/{TEAM}/{ADDON}"
PAGES = ("list", "detail", "preview", "save")
ONE_AT_A_TIME = asyncio.Lock()


def scale_time(*, before: bool) -> None:
    """Shorten the minute, the keep-warm round's interval and a chart repo's 10 minutes.

    ``before``: no keep-warm round, and a chart repo's details kept a minute.
    """
    # Final constants, read at call time: shortened here, for the bench alone
    setattr(cache, "MAX_AGE", MAX_AGE)  # noqa: B010
    setattr(repositories, "CHART_MAX_AGE", MAX_AGE if before else CHART_MAX_AGE)  # noqa: B010
    setattr(day2_main, "KEEP_WARM_EVERY", 3600.0 if before else KEEP_WARM_EVERY)  # noqa: B010


class SlowGitLab:
    """The in-memory GitLab, waiting ``latency`` before each call and counting them."""

    def __init__(self, inner: InMemoryGitLab, latency: float) -> None:
        """Wrap ``inner``; each call waits ``latency`` seconds."""
        self._inner = inner
        self._latency = latency
        self.calls: Counter[str] = Counter()

    def __getattr__(self, name: str) -> Any:
        """``inner``'s attribute; a public method waits and is counted."""
        target = getattr(self._inner, name)
        if not callable(target) or name.startswith("_"):
            return target

        async def call(*args: Any, **kwargs: Any) -> Any:
            self.calls[name] += 1
            await asyncio.sleep(self._latency)
            return await target(*args, **kwargs)

        return call


def ok(response: httpx.Response) -> Any:
    """The JSON of a 2xx answer; anything else stops the bench."""
    if not response.is_success:
        request = response.request
        raise SystemExit(
            f"{request.method} {request.url} answered {response.status_code}: {response.text}"
        )
    return response.json()


class Visitor:
    """One page's visitor: a day2 app of its own, its GitLab calls counted."""

    def __init__(self, page: str, inner: InMemoryGitLab, latency: float) -> None:
        """A new app for ``page`` on ``inner``, every call waiting ``latency``."""
        self.page = page
        self.gitlab = SlowGitLab(inner, latency)
        config = Config(
            runtime=RuntimeSettings(environment=Environment.TEST, git_backend=GitBackend.FAKE),
            auth=AuthSettings(
                jwt_secret_key=SecretStr("bench-jwt-secret-of-at-least-32-characters")
            ),
            day2=Day2Settings(
                day2_sigs_group_path="sigs",
                day1_gitlab_project_id="gitops-day1/platform-config",
                day2_cache_ttl_seconds=TTL,
            ),
            gitlab=None,
        )
        self.app = day2_main.create_app(config, gitlab=self.gitlab)  # ty: ignore[invalid-argument-type]
        token = self.app.state.session_tokens.issue(User("bench", Role.ADMIN))
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app),
            base_url="http://day2",
            headers={"Authorization": f"Bearer {token}"},
        )
        self._edits = 0

    async def _list(self) -> None:
        for answer in await asyncio.gather(*(self.client.get(p) for p in LIST)):
            ok(answer)

    async def _detail(self) -> None:
        ok(await self.client.get(DETAIL))

    async def _preview(self) -> dict[str, Any]:
        """Save's dry run; the body that confirms what it showed, for the Save itself."""
        self._edits += 1
        body = {"values": {"bench": self._edits}}
        plan = ok(await self.client.put(EDIT, params={"dry_run": "true"}, json=body))
        return {
            **body,
            "confirm_changes": plan["needs_confirmation"],
            "expected_digest": plan["digest"],
        }

    async def _save(self, body: dict[str, Any]) -> None:
        ok(await self.client.put(EDIT, json=body))

    async def _timed(self) -> Callable[[], Awaitable[object]]:
        """What is timed: the page's requests (a save's, after an untimed preview)."""
        if self.page == "save":
            return partial(self._save, await self._preview())
        return {"list": self._list, "detail": self._detail, "preview": self._preview}[self.page]

    async def load(self, label: str) -> str:
        """Load the page once: a line with how long it took and the calls made meanwhile."""
        async with ONE_AT_A_TIME:
            load = await self._timed()
            self.gitlab.calls.clear()
            started = time.perf_counter()
            await load()
            took = time.perf_counter() - started
            calls = dict(sorted(self.gitlab.calls.items()))
        total = sum(calls.values())
        return f"{label:<10} {self.page:<8} {took:6.2f}s {total:4d} calls  {calls}"


@asynccontextmanager
async def visiting(visitor: Visitor, *, lifespan: bool) -> AsyncIterator[Visitor]:
    """``visitor``'s client open; with ``lifespan``, its app's warm-up and keep-warm rounds run."""
    async with AsyncExitStack() as stack:
        await stack.enter_async_context(visitor.client)
        if lifespan:
            await stack.enter_async_context(visitor.app.router.lifespan_context(visitor.app))
        yield visitor


async def walk(page: str, inner: InMemoryGitLab, latency: float, start: float) -> list[str]:
    """One page through every case: one line each."""
    settle = latency * 5  # a background refresh's calls in a row, and some room
    lines: list[str] = []
    await asyncio.sleep(start)
    # No lifespan: no warm-up and no keep-warm round, as when nobody uses day2.
    async with visiting(Visitor(page, inner, latency), lifespan=False) as visitor:
        for label, pause in (
            ("cold", 0.0),
            ("warm", 0.0),
            ("expired", TTL + settle),
            ("idle", MAX_AGE + settle),
            ("idle-long", CHART_MAX_AGE + settle),
        ):
            await asyncio.sleep(pause)
            if label != "cold" or page != "save":  # a first visit reads; Saves start at warm
                lines.append(await visitor.load(label))
    # Someone uses day2, then nobody for a minute while the keep-warm rounds run.
    async with visiting(Visitor(page, inner, latency), lifespan=True) as visitor:
        await asyncio.sleep(settle)
        lines.append(await visitor.load("visit"))
        await asyncio.sleep(MAX_AGE + settle)
        lines.append(await visitor.load("quiet"))
    return lines


async def main() -> None:
    """Walk every page through every case, and print the lines case by case."""
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--latency", type=float, default=0.2, help="seconds per GitLab call")
    parser.add_argument("--before", action="store_true", help="without the 2026-12-11 amendment")
    args = parser.parse_args()
    scale_time(before=args.before)
    inner = InMemoryGitLab(base_url=FAKE_GITLAB_URL)
    fixtures = load_fixture_projects(
        default_fixture_root(), substitutions={"GITLAB_URL": FAKE_GITLAB_URL}
    )
    seed_fake(inner, fixtures)
    walks = await asyncio.gather(
        *(walk(page, inner, args.latency, start=3.0 * i) for i, page in enumerate(PAGES))
    )
    lines = [line for one in walks for line in one]
    for case in ("cold", "warm", "expired", "idle", "idle-long", "visit", "quiet"):
        for line in lines:
            if line.split()[0] == case:
                print(line)


if __name__ == "__main__":
    asyncio.run(main())
