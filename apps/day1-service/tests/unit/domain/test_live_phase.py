"""A live status in one word, and every reason in it, as the export's series say them."""

from __future__ import annotations

import pytest

from wingman_day1.domain.status import (
    LivePhase,
    LiveStatus,
    NodePoolHealth,
    live_phase,
    reasons,
)

FULL = NodePoolHealth("large", 2, 2, ())
SHORT = NodePoolHealth("small", 1, 2, ())
BROKEN = NodePoolHealth("small", 2, 2, ("Ready=False",))


@pytest.mark.parametrize(
    ("status", "phase"),
    [
        (LiveStatus("c", "h", "n", node_pools=(FULL,)), LivePhase.READY),
        (LiveStatus("c", "h", "n", node_pools=(FULL, SHORT)), LivePhase.PROVISIONING),
        (LiveStatus("c", "h", "n", node_pools=(FULL, BROKEN)), LivePhase.PROVISIONING),
        (LiveStatus("c", "h", "n", hc_problems=("x",), node_pools=(FULL,)), LivePhase.ERROR),
        (LiveStatus("c", "h", "n"), LivePhase.UNKNOWN),
        (LiveStatus("c", "h", "n", error="down"), LivePhase.UNREAD),
    ],
)
def test_the_phase_follows_the_webs_rule(status: LiveStatus, phase: LivePhase) -> None:
    assert live_phase(status) is phase


def test_the_reasons_name_the_node_pool_and_come_once() -> None:
    pools = (FULL, BROKEN, BROKEN)
    status = LiveStatus("c", "h", "n", hc_problems=("a", "a", "b"), node_pools=pools)
    assert reasons(status) == (("", "a"), ("", "b"), ("small", "Ready=False"))
    assert reasons(LiveStatus("c", "h", "n", error="down")) == (("", "down"),)


def test_a_short_node_pool_says_how_short_and_what_it_updates() -> None:
    updating = NodePoolHealth("mid", 2, 3, (), updating="version")
    status = LiveStatus("c", "h", "n", node_pools=(FULL, SHORT, updating))
    assert reasons(status) == (
        ("small", "1 of 2 nodes ready"),
        ("mid", "2 of 3 nodes ready, updating its version"),
    )
