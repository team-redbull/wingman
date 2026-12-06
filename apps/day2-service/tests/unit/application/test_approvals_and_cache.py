"""Approvals by (team, iid), history, and the cache invalidation each write owes (ADR-0011)."""

from __future__ import annotations

from collections import Counter
from typing import Any

import pytest

from wingman_core.application.approvals import SelfApprovalError, UnmanagedProjectError
from wingman_core.domain.errors import NotFoundError, RevisionConflictError
from wingman_core.domain.git import FileChange, RepoPath
from wingman_core.domain.merge_request import MRState, NewMergeRequest
from wingman_core.domain.users import User
from wingman_core.infrastructure.cache import TtlCache
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day2.application.approvals import FileEdit
from wingman_day2.application.changes.install import InstallSpec
from wingman_day2.application.changes.plan import ChangeResult
from wingman_day2.application.services import Day2Services
from wingman_day2.domain.errors import ChangeRefusedError, UnknownTeamError

HERZI = "hosted:site1:prod:ocp4-prod-mce-site1-a:ocp4-prod-herzi-site1"
HERZI_DIR = "sites/site1/prod/mces/ocp4-prod-mce-site1-a/ocp4-prod-herzi-site1"


async def install(services: Day2Services, user: User, team: str, chart: str) -> ChangeResult:
    return await services.changes.install(
        "ocp4-prod-hawk-site1" if team != "redbull" else HERZI, InstallSpec(team, chart), user
    )


# ── approvals ───────────────────────────────────────────────────────────────


async def test_pending_lists_wingman_mrs_of_every_team_with_the_real_requester(
    services: Day2Services, jane_user: User
) -> None:
    await install(services, jane_user, "redbull", "bmhgen")
    await install(services, jane_user, "lynx", "backup")
    pending = await services.approvals.pending()
    assert [(c.team.name, c.change.requested_by) for c in pending] == [
        ("lynx", "jane"),
        ("redbull", "jane"),
    ]


async def test_the_same_iid_in_two_teams_never_gets_confused(
    services: Day2Services, gitlab: InMemoryGitLab, jane_user: User, bob_user: User
) -> None:
    redbull = await install(services, jane_user, "redbull", "bmhgen")
    lynx = await install(services, jane_user, "lynx", "backup")
    assert redbull.merge_request.ref.iid == lynx.merge_request.ref.iid == 1
    merged = await services.approvals.approve(
        "lynx", 1, sha=lynx.merge_request.sha, approver=bob_user
    )
    assert merged.state is MRState.MERGED
    still = await gitlab.get_merge_request(redbull.merge_request.ref)
    assert still.state is MRState.OPENED


async def test_nobody_approves_their_own_change_and_a_moved_branch_is_not_merged(
    services: Day2Services, gitlab: InMemoryGitLab, jane_user: User, bob_user: User
) -> None:
    result = await install(services, jane_user, "redbull", "bmhgen")
    mr = result.merge_request
    with pytest.raises(SelfApprovalError):
        await services.approvals.approve("redbull", 1, sha=mr.sha, approver=jane_user)
    await gitlab.commit(
        mr.ref.project_id,
        branch=mr.source_branch,
        message="pushed after review",
        changes=[FileChange.create(RepoPath(f"{HERZI_DIR}/bmhgen/extra.yaml"), "x: 1\n")],
    )
    with pytest.raises(RevisionConflictError):
        await services.approvals.approve("redbull", 1, sha=mr.sha, approver=bob_user)


async def test_detail_edit_and_reject(
    services: Day2Services, gitlab: InMemoryGitLab, jane_user: User, bob_user: User
) -> None:
    installed = await install(services, jane_user, "redbull", "bmhgen")
    change, diffs = await services.approvals.detail("redbull", 1)
    path = f"{HERZI_DIR}/bmhgen/values.yaml"
    assert [str(d.new_path) for d in diffs] == [path]
    assert change.change.title is not None
    with pytest.raises(ChangeRefusedError) as outside:
        await services.approvals.edit("redbull", 1, [FileEdit("README.md", "x")], "", bob_user)
    assert outside.value.details["rule"] == "path-not-in-mr"
    with pytest.raises(ChangeRefusedError):
        await services.approvals.edit("redbull", 1, [FileEdit("../x", "x")], "", bob_user)
    edited, _ = await services.approvals.edit(
        "redbull", 1, [FileEdit(path, "replicas: 5\n")], "tune", bob_user
    )
    branch = edited.change.merge_request.source_branch
    assert gitlab.snapshot(edited.change.merge_request.ref.project_id, branch)[path] == (
        "replicas: 5\n"
    )
    # Read at the install commit; bob's edit changed the file after it.
    stale = installed.merge_request.sha
    with pytest.raises(RevisionConflictError):
        await services.approvals.edit(
            "redbull", 1, [FileEdit(path, "replicas: 6\n", stale)], "", bob_user
        )
    closed = await services.approvals.reject("redbull", 1)
    assert closed.state is MRState.CLOSED
    with pytest.raises(ChangeRefusedError) as not_open:
        await services.approvals.edit("redbull", 1, [FileEdit(path, "a: 1\n")], "", bob_user)
    assert not_open.value.details["rule"] == "mr-not-open"


async def test_approvals_refuse_unknown_teams_and_non_wingman_mrs(
    services: Day2Services, gitlab: InMemoryGitLab
) -> None:
    with pytest.raises(UnknownTeamError):
        await services.approvals.detail("nope", 1)
    pid = (await gitlab.get_project("sigs/orca")).id
    await gitlab.commit(
        pid,
        branch="by-hand",
        start_branch="main",
        message="by hand",
        changes=[FileChange.create(RepoPath("x.yaml"), "a: 1\n")],
    )
    await gitlab.create_merge_request(pid, NewMergeRequest("by-hand", "main", "manual change"))
    with pytest.raises(UnmanagedProjectError):
        await services.approvals.detail("orca", 1)


# ── history ─────────────────────────────────────────────────────────────────


async def test_history_commits_mrs_and_diffs_across_teams(
    services: Day2Services, jane_user: User, bob_user: User
) -> None:
    result = await install(services, jane_user, "redbull", "bmhgen")
    await services.approvals.approve("redbull", 1, sha=result.merge_request.sha, approver=bob_user)
    commits = await services.audit.commits(per_page=50, page=1)
    assert {c.team for c in commits} == {"falcon", "lynx", "orca", "redbull"}
    assert commits == sorted(commits, key=lambda c: c.commit.authored_at, reverse=True)
    assert len(await services.audit.commits(per_page=2, page=2)) == 2
    mrs = await services.audit.merge_requests(per_page=10, page=1)
    assert [(m.team, m.merge_request.state) for m in mrs] == [("redbull", MRState.MERGED)]
    history = await services.audit.cluster_history("ocp4-prod-herzi-site1")
    # As `git log -- <path>`: the merge commit matches its branch parent, so the
    # newest entry is the commit that wrote the chart, not the merge.
    assert history[0].team == "redbull" and history[0].commit.title.startswith("Install bmhgen")
    team, diff = await services.audit.commit_diff(history[0].commit.id)
    assert team == "redbull" and [str(d.new_path) for d in diff] == [
        f"{HERZI_DIR}/bmhgen/values.yaml"
    ]
    with pytest.raises(NotFoundError):
        await services.audit.commit_diff("f" * 40, team="redbull")
    assert await services.audit.cluster_history("ocp4-upgrade-demo") == []


async def test_audit_mrs_are_newest_created_first_whatever_was_updated_last(
    services: Day2Services, jane_user: User, bob_user: User
) -> None:
    # As day1's audit and the web's merged list: by creation, not by update.
    older = await install(services, jane_user, "redbull", "bmhgen")
    await install(services, jane_user, "lynx", "backup")
    await services.approvals.approve("redbull", 1, sha=older.merge_request.sha, approver=bob_user)
    mrs = await services.audit.merge_requests(per_page=10, page=1)
    assert [m.team for m in mrs] == ["lynx", "redbull"]
    [first] = await services.audit.merge_requests(per_page=1, page=1)
    assert first.team == "lynx"


# ── cache invalidation: each fails if its write path stops invalidating ─────


async def test_opening_an_mr_shows_up_in_pending_immediately(
    services: Day2Services, jane_user: User
) -> None:
    assert await services.approvals.pending() == []  # now cached for the TTL
    await install(services, jane_user, "redbull", "bmhgen")
    assert len(await services.approvals.pending()) == 1


async def test_merging_shows_the_chart_as_installed_immediately(
    services: Day2Services, jane_user: User, bob_user: User
) -> None:
    result = await install(services, jane_user, "redbull", "bmhgen")
    before = await services.installed.for_cluster(HERZI)  # tree cached, MR not merged yet
    assert [c.app.chart for c in before.installed] == ["cluster-roles"]
    await services.approvals.approve("redbull", 1, sha=result.merge_request.sha, approver=bob_user)
    after = await services.installed.for_cluster(HERZI)
    assert [c.app.chart for c in after.installed] == ["bmhgen", "cluster-roles"]
    assert await services.approvals.pending() == []


async def test_rejecting_clears_the_pending_list(services: Day2Services, jane_user: User) -> None:
    await install(services, jane_user, "redbull", "bmhgen")
    assert len(await services.approvals.pending()) == 1
    await services.approvals.reject("redbull", 1)
    assert await services.approvals.pending() == []


async def test_writes_clear_exactly_the_project_they_changed(
    services: Day2Services, gitlab: InMemoryGitLab, jane_user: User
) -> None:
    await services.topology.load()
    # Changes Wingman did not make: each repo shows them only once its head is checked again.
    for team in ("redbull", "lynx"):
        await gitlab.commit(
            (await gitlab.get_project(f"sigs/{team}")).id,
            branch="main",
            message="outside Wingman",
            changes=[FileChange.create(RepoPath("operators/outside/outside.yaml"), "a: 1\n")],
        )
    await install(services, jane_user, "redbull", "bmhgen")
    topology = await services.topology.load()
    seen = {s.team.name: s.repo.tree.is_dir(RepoPath("operators/outside")) for s in topology.teams}
    assert (seen["redbull"], seen["lynx"]) == (True, False)


async def test_each_repo_is_read_once_per_commit(
    services: Day2Services, gitlab: InMemoryGitLab, cache: TtlCache, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: Counter[str] = Counter()
    for name in ("get_branch", "read_archive", "read_file", "list_tree"):
        method = getattr(gitlab, name)

        def counted(*args: object, _name: str = name, _method: Any = method, **kw: object) -> Any:
            calls[_name] += 1
            return _method(*args, **kw)

        monkeypatch.setattr(gitlab, name, counted)
    await services.catalog.entries()
    repos = calls["read_archive"]
    assert repos == len(await gitlab.list_group_projects("sigs")) + 1  # the teams and day1
    assert calls["read_file"] == calls["list_tree"] == 0
    calls.clear()
    await services.catalog.entries()
    assert calls == Counter()  # within the TTL: nothing
    cache.invalidate_prefix("snapshot-head:")  # as when the TTL runs out
    await services.catalog.entries()
    assert calls == Counter(get_branch=repos)  # one head check per repo, no file read
