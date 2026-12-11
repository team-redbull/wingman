"""The warm-up and the keep-warm round (ADR-0041 and its 2026-12-11 amendment).

start_warm_up runs in the background, logs a failure, never raises; start_keep_warm
runs a round only while someone used the service, and survives failed rounds.
"""

from __future__ import annotations

import asyncio
import logging

import pytest

from wingman_core.infrastructure.warm_up import Activity, start_keep_warm, start_warm_up


async def test_a_warm_up_runs_in_the_background() -> None:
    done = asyncio.Event()

    async def warm() -> None:
        done.set()

    await start_warm_up("svc", warm)
    assert done.is_set()


async def test_a_failed_warm_up_is_logged_not_raised(caplog: pytest.LogCaptureFixture) -> None:
    async def warm() -> None:
        raise RuntimeError("GitLab down")

    with caplog.at_level(logging.WARNING):
        await start_warm_up("svc", warm)
    assert "svc warm-up failed: RuntimeError: GitLab down" in caplog.text


async def test_a_warm_up_is_cancelled_on_shutdown() -> None:
    started = asyncio.Event()

    async def warm() -> None:
        started.set()
        await asyncio.sleep(3600)

    task = start_warm_up("svc", warm)
    await started.wait()
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


class Seconds:
    """A monotonic clock moved by hand."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class Ticks:
    """The keep-warm loop's sleep, stepped by the test: each sleep ends at the next tick."""

    def __init__(self) -> None:
        self.waits: list[float] = []
        self._tick = asyncio.Event()

    async def __call__(self, seconds: float) -> None:
        self.waits.append(seconds)
        await self._tick.wait()
        self._tick.clear()

    async def tick(self) -> None:
        """End the current sleep and let the round that follows run."""
        self._tick.set()
        for _ in range(5):
            await asyncio.sleep(0)


class Rounds:
    """A keep-warm round that counts itself and fails while ``failing``."""

    def __init__(self) -> None:
        self.ran = 0
        self.failing = False
        self.outcomes: list[bool] = []

    async def __call__(self) -> None:
        self.ran += 1
        if self.failing:
            raise RuntimeError("GitLab down")


def keep_warm(rounds: Rounds, activity: Activity, ticks: Ticks) -> asyncio.Task[None]:
    return start_keep_warm(
        "svc",
        rounds,
        activity=activity,
        every=45,
        while_used_within=1800,
        on_round=rounds.outcomes.append,
        sleep=ticks,
    )


def test_activity_is_a_logged_in_request_within_the_window() -> None:
    clock = Seconds()
    activity = Activity(clock=clock)
    assert not activity.within(1800)  # nobody yet
    activity.note()
    clock.now += 1800
    assert activity.within(1800)
    clock.now += 1
    assert not activity.within(1800)


async def test_a_round_runs_only_while_someone_used_the_service() -> None:
    clock, ticks, rounds = Seconds(), Ticks(), Rounds()
    activity = Activity(clock=clock)
    task = keep_warm(rounds, activity, ticks)
    await ticks.tick()
    assert rounds.ran == 0  # nobody has used it: no GitLab call at all
    activity.note()
    await ticks.tick()
    await ticks.tick()
    assert rounds.ran == 2 and rounds.outcomes == [True, True]
    clock.now += 1801  # idle for longer than the window: the rounds stop
    await ticks.tick()
    assert rounds.ran == 2
    activity.note()  # and start again with the next request
    await ticks.tick()
    assert rounds.ran == 3
    assert set(ticks.waits) == {45}
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


async def test_a_failed_round_is_logged_counted_and_the_next_waits_longer(
    caplog: pytest.LogCaptureFixture,
) -> None:
    ticks, rounds = Ticks(), Rounds()
    activity = Activity(clock=Seconds())
    activity.note()
    rounds.failing = True
    task = keep_warm(rounds, activity, ticks)
    with caplog.at_level(logging.WARNING):
        for _ in range(5):
            await ticks.tick()
    assert "svc keep-warm round failed (5 in a row): RuntimeError: GitLab down" in caplog.text
    assert rounds.outcomes == [False] * 5
    assert ticks.waits == [45, 90, 180, 360, 360, 360]  # doubles, up to eight times
    rounds.failing = False
    await ticks.tick()
    await ticks.tick()
    assert rounds.outcomes[-2:] == [True, True]
    assert ticks.waits[-2:] == [45, 45]  # a round that succeeds ends the back-off
    assert not task.done()  # the loop never stopped
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
