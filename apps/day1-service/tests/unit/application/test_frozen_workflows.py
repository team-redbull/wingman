"""The workflows behind the change freeze (ADR-0079): a start in scope is refused, reads pass."""

from __future__ import annotations

import datetime as dt
from typing import Any, cast

import pytest

from wingman_core.domain.freezes import ChangesFrozenError, Freeze
from wingman_day1.application.freezes import FreezeService
from wingman_day1.application.frozen_workflows import FrozenUninstall, FrozenUpgrade
from wingman_day1.domain.upgrades import UpgradeDecision

FREEZE = Freeze("freeze-x", "why", dt.datetime(2030, 1, 1, tzinfo=dt.UTC))


class Freezes:
    """Refuses every MCE and cluster it was told is frozen; records what was asked."""

    def __init__(self, *frozen: str) -> None:
        self.frozen = set(frozen)
        self.asked: list[str] = []

    async def require_mce(self, mce: str) -> None:
        self.asked.append(mce)
        if mce in self.frozen:
            raise ChangesFrozenError(FREEZE)

    async def require_cluster(self, name: str) -> None:
        self.asked.append(name)
        if name in self.frozen:
            raise ChangesFrozenError(FREEZE)


class Recorder:
    """Any workflow: records each call it is passed."""

    def __init__(self) -> None:
        self.calls: list[str] = []

    def __getattr__(self, name: str) -> Any:
        async def call(*args: object, **kwargs: object) -> str:
            self.calls.append(name)
            return name

        return call


async def test_an_uninstall_on_a_frozen_mce_is_refused_and_its_reads_pass() -> None:
    inner, freezes = Recorder(), Freezes("m-a")
    uninstall = FrozenUninstall(cast("Any", inner), cast("FreezeService", freezes))
    with pytest.raises(ChangesFrozenError):
        await uninstall.start(server_name="s", mce="m-a", namespace=None)
    assert await uninstall.start(server_name="s", mce="m-b", namespace=None) == "start"
    assert await uninstall.runs() == "runs"
    assert inner.calls == ["start", "runs"]


async def test_an_upgrade_may_still_be_paused_aborted_or_a_proposal_rejected() -> None:
    inner, freezes = Recorder(), Freezes("ocp4-prod-lark-site1")
    upgrade = FrozenUpgrade(cast("Any", inner), cast("FreezeService", freezes))
    run = "upgrade-cluster-ocp4-prod-lark-site1"
    for decision in (UpgradeDecision.PAUSE, UpgradeDecision.ABORT):
        await upgrade.decide(run, decision, by="alice")
    await upgrade.decide_action(run, "a1", approve=False, by="alice")
    with pytest.raises(ChangesFrozenError):
        await upgrade.decide(run, UpgradeDecision.APPROVE, by="alice")
    with pytest.raises(ChangesFrozenError):
        await upgrade.decide_action(run, "a1", approve=True, by="alice")
    assert inner.calls == ["decide", "decide", "decide_action"]
    assert freezes.asked == ["ocp4-prod-lark-site1"] * 2
    assert await upgrade.targets("ocp4-prod-lark-site1") == "targets"
