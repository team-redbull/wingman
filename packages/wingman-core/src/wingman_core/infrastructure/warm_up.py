"""Warm a replica's cache in the background, so its visitors do not pay (ADR-0041).

A new pod (a deploy, a restart, a scale-up) starts with an empty cache, and
its first cluster list reads every repository and every cluster's last
change. The warm-up makes those reads as the service starts. It never holds
up readiness: a request that arrives meanwhile joins the same fetches
(single-flight), and a failed warm-up is only logged, since the first real
read retries it and reports its error itself. Readiness asks GitLab only until
it has answered once (``ready_once``, ADR-0054); after that, a GitLab failure
is reported the same way, by the request that meets it.

Once warm, a cache goes cold again after a quiet minute: nothing older than
the cache's ``MAX_AGE`` is answered, so the next visitor waits on GitLab. The
keep-warm round (ADR-0041's 2026-12-11 amendment) reads again what every page
starts from, every few tens of seconds, but only while someone has made a
logged-in request recently (``Activity``): an idle service makes no GitLab
calls. A failed round is logged and the next waits longer; the loop never
stops until the service does.
"""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from typing import Final

logger = logging.getLogger(__name__)

MAX_BACKOFF_DOUBLINGS: Final = 3
"""After failed rounds in a row, the wait doubles, up to eight times ``every``."""


def start_warm_up(name: str, warm: Callable[[], Awaitable[object]]) -> asyncio.Task[None]:
    """Run ``warm()`` in the background; the caller cancels the task on shutdown."""

    async def run() -> None:
        started = time.perf_counter()
        try:
            await warm()
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - a warm-up logs any failure, never raises
            logger.warning("%s warm-up failed: %s: %s", name, type(exc).__name__, exc)
        else:
            logger.info("%s warm-up done in %.2fs", name, time.perf_counter() - started)

    return asyncio.create_task(run(), name=f"{name}-warm-up")


class Activity:
    """When the service last answered a logged-in request: someone is using it."""

    def __init__(self, *, clock: Callable[[], float] = time.monotonic) -> None:
        """Measure on ``clock`` (seconds; monotonic)."""
        self._clock = clock
        self._last: float | None = None

    def note(self) -> None:
        """A logged-in request arrived now."""
        self._last = self._clock()

    def within(self, seconds: float) -> bool:
        """Whether one arrived in the last ``seconds``."""
        return self._last is not None and self._clock() - self._last <= seconds


def start_keep_warm(
    name: str,
    refresh: Callable[[], Awaitable[object]],
    *,
    activity: Activity,
    every: float,
    while_used_within: float,
    on_round: Callable[[bool], None] = lambda ok: None,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> asyncio.Task[None]:
    """Run ``refresh()`` every ``every`` seconds while someone uses the service.

    A round runs only if ``activity`` saw a logged-in request in the last
    ``while_used_within`` seconds. ``on_round`` hears whether each round
    succeeded. A failed round is logged and the wait doubles, up to
    :data:`MAX_BACKOFF_DOUBLINGS` times, until one succeeds. The caller
    cancels the task on shutdown.
    """

    async def run() -> None:
        failed = 0
        while True:
            await sleep(every * 2 ** min(failed, MAX_BACKOFF_DOUBLINGS))
            if not activity.within(while_used_within):
                continue
            try:
                await refresh()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - a round logs any failure; the loop goes on
                failed += 1
                logger.warning(
                    "%s keep-warm round failed (%d in a row): %s: %s",
                    name,
                    failed,
                    type(exc).__name__,
                    exc,
                )
                on_round(False)
            else:
                failed = 0
                on_round(True)

    return asyncio.create_task(run(), name=f"{name}-keep-warm")
