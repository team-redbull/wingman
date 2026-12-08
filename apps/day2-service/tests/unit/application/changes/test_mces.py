"""Deploy on specific MCEs, step by step: which keys name an MCE, and how the MRs are opened."""

from __future__ import annotations

import logging

import pytest

from wingman_core.domain.errors import (
    AmbiguousWriteError,
    GitError,
    GitUnavailableError,
    InvalidRequestError,
)
from wingman_core.domain.users import User
from wingman_day2.application.changes.mces import (
    MAX_INSTALL_CONCURRENCY,
    MceInstall,
    Planned,
    mce_ref,
    open_each,
)
from wingman_day2.application.changes.plan import ChangePlan, ChangeResult
from wingman_day2.application.services import Day2Services
from wingman_day2.domain.clusters import ClusterKind, ClusterRef
from wingman_day2.domain.errors import ChangeRefusedError

PROD = "mce:site1:prod:ocp4-prod-mce-site1-a"
HOSTED = "hosted:site1:prod:ocp4-prod-mce-site1-a:ocp4-prod-herzi-site1"


def test_an_mce_id_names_its_mce() -> None:
    ref = mce_ref(PROD)
    assert ref.kind is ClusterKind.MCE and ref.id == PROD


@pytest.mark.parametrize(
    ("key", "says"),
    [
        ("ocp4-prod-mce-site1-a", "is not an MCE id (mce:<site>:<env>:<mce>)"),
        ("mce:site1:prod", "is not an MCE id (mce:<site>:<env>:<mce>)"),
        (HOSTED, "deploy on specific MCEs installs on MCE hubs only"),
        ("hub", "deploy on specific MCEs installs on MCE hubs only"),
    ],
)
def test_any_other_key_refuses_the_whole_request(key: str, says: str) -> None:
    with pytest.raises(ChangeRefusedError) as raised:
        mce_ref(key)
    assert raised.value.details == {"rule": "not-an-mce", "cluster": key}
    assert says in raised.value.detail


async def _planned(services: Day2Services, count: int) -> list[Planned]:
    """``count`` installs on the same MCE, each with a plan (what the MRs hold does not matter)."""
    topology = await services.topology.load()
    summary = topology.cluster(ClusterRef.parse(PROD))
    state = topology.team("redbull")
    return [(MceInstall(summary.ref), ChangePlan(state, summary)) for _ in range(count)]


class _Opener:
    """Opens nothing: raises ``errors`` in turn, and counts the calls."""

    def __init__(self, *errors: GitError) -> None:
        self.errors = list(errors)
        self.calls = 0

    async def __call__(self, plan: ChangePlan) -> ChangeResult:
        self.calls += 1
        raise self.errors.pop(0)


async def test_a_refused_mce_is_passed_through_and_not_opened(jane_user: User) -> None:
    refused = MceInstall(ClusterRef.parse(PROD), refused=ChangeRefusedError("installed"))
    opener = _Opener()
    done = await open_each([(refused, None)], opener, user=jane_user, team="redbull", chart="x")
    assert done == (refused,) and opener.calls == 0


async def test_a_refusal_by_gitlab_fails_that_mce_only(
    services: Day2Services, jane_user: User
) -> None:
    planned = await _planned(services, 3)
    opener = _Opener(*(InvalidRequestError("refused") for _ in planned))
    done = await open_each(planned, opener, user=jane_user, team="redbull", chart="x")
    assert opener.calls == 3
    assert [type(i.failed) for i in done] == [InvalidRequestError] * 3


@pytest.mark.parametrize("unanswered", [GitUnavailableError, AmbiguousWriteError])
async def test_once_gitlab_does_not_answer_no_more_are_started(
    services: Day2Services,
    jane_user: User,
    unanswered: type[GitError],
    caplog: pytest.LogCaptureFixture,
) -> None:
    planned = await _planned(services, MAX_INSTALL_CONCURRENCY + 2)
    opener = _Opener(unanswered("no answer"))
    with caplog.at_level(logging.WARNING, logger="wingman_day2.application.changes"):
        done = await open_each(planned, opener, user=jane_user, team="redbull", chart="x")
    assert opener.calls == 1
    first, *rest = done
    assert isinstance(first.failed, unanswered) and first.status == "failed"
    for install in rest:
        assert isinstance(install.failed, GitUnavailableError)
        assert str(install.failed).startswith("not sent: GitLab did not answer for ")
    # The one MR that was tried is logged, under the area's logger.
    (record,) = caplog.records
    assert record.name == "wingman_day2.application.changes"
    assert record.__dict__["event"] == "mce_install_not_opened"
