"""Edit add-on changes the add-on's OCP-version pins in its one MR (ADR-0043, 2026-12-04).

The fixture's ``redbull/cluster-roles`` tracks ``main`` (its chart repo also
has the branches ``2.0.0`` and ``2.1.5-hotfix``) on four hosted clusters and a
UPI cluster: eyal and itay run OCP 4.20.9, herzi, karniol and dok 4.16.27.
Each test pins it by hand first, as a person would have.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from functools import partial

import pytest
import yaml

from wingman_core.domain.errors import RevisionConflictError
from wingman_core.domain.git import ChangeKind, FileChange, RepoPath
from wingman_core.domain.mr_conventions import parse_mr_title
from wingman_core.domain.users import User
from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day2.application.authoring.plan import AuthoringResult, Effect
from wingman_day2.application.services import Day2Services
from wingman_day2.application.team_default import TeamDefaultEdit
from wingman_day2.domain.errors import (
    ChangeRefusedError,
    ChartAlreadyInstalledError,
    ChartNotInstalledError,
    TeamReadOnlyError,
)
from wingman_day2.domain.findings import Rule
from wingman_day2.domain.ocp_pins import PinChange, PinEdits, PinSpec
from wingman_day2.infrastructure.repositories import GitLabSigsRepository
from wingman_day2.settings import FAKE_GITLAB_URL

PINS = "operators/cluster-roles/ocp-versions"
EYAL = "hosted:site1:prep:ocp4-prep-mce-site1-a:ocp4-prep-eyal-site1"
ITAY = "hosted:site1:prep:ocp4-prep-mce-site1-a:ocp4-prep-itay-site1"
OLD = "4.16.27"
NEW = "4.20.9"
AHEAD = "4.21.3"
PIN_TEXT = "# 4.20.9 needs the RBAC fix of the hotfix branch\ntargetRevision: 2.1.5-hotfix\n"

Commit = Callable[..., Awaitable[None]]


@pytest.fixture
def by_hand(gitlab: InMemoryGitLab, sigs: GitLabSigsRepository, services: Day2Services) -> Commit:
    """Commit to sigs/redbull's main as a person would, and drop day2's reads of it."""

    async def commit(*changes: FileChange) -> None:
        project = await gitlab.get_project("sigs/redbull")
        await gitlab.commit(project.id, branch="main", message="by hand", changes=list(changes))
        sigs.invalidate((await services.topology.load()).team("redbull").team)

    return commit


async def pinned(commit: Commit) -> None:
    """cluster-roles pinned on 4.20.9 (a comment, values) and 4.16.27 (a revision only)."""
    await commit(
        FileChange.create(RepoPath(f"{PINS}/{NEW}/cluster-roles.yaml"), PIN_TEXT),
        FileChange.create(RepoPath(f"{PINS}/{NEW}/values.yaml"), "extra: 1\n"),
        FileChange.create(RepoPath(f"{PINS}/{OLD}/cluster-roles.yaml"), "targetRevision: 2.0.0\n"),
    )


async def read_at(services: Day2Services) -> str:
    """The commit the add-on was read at, as Edit add-on sends it back (ADR-0035)."""
    detail = await services.operators.detail("redbull", "cluster-roles")
    assert detail.catalog is not None
    file = detail.catalog.deploy.file or detail.catalog.values.file
    assert file is not None
    return file.last_commit_id


async def confirmed(write: Callable[..., Awaitable[AuthoringResult]]) -> AuthoringResult:
    preview = await write(dry_run=True)
    assert preview.merge_request is None
    return await write(
        confirm_changes=preview.plan.needs_confirmation, expected_digest=preview.plan.digest
    )


def edit(pins: PinEdits, at: str | None = None) -> TeamDefaultEdit:
    return TeamDefaultEdit(pins=pins, last_commit_id=at)


async def test_pins_are_added_changed_and_removed_in_one_merge_request(
    services: Day2Services, gitlab: InMemoryGitLab, jane_user: User, by_hand: Commit
) -> None:
    await pinned(by_hand)
    at = await read_at(services)
    pins = edit(
        PinEdits(
            add=(PinSpec(AHEAD, "2.1.5-hotfix"),),
            change=((NEW, PinChange(target_revision="2.0.0", values={"extra": 2})),),
            remove=(OLD,),
        ),
        at,
    )
    write = partial(services.team_default.update, "redbull", "cluster-roles", pins, jane_user)
    result = await confirmed(write)
    plan = result.plan

    assert [(c.kind, str(c.path), c.last_commit_id) for c in plan.changes] == [
        (ChangeKind.CREATE, f"{PINS}/{AHEAD}/cluster-roles.yaml", None),
        (ChangeKind.UPDATE, f"{PINS}/{NEW}/cluster-roles.yaml", at),
        (ChangeKind.UPDATE, f"{PINS}/{NEW}/values.yaml", at),
        (ChangeKind.DELETE, f"{PINS}/{OLD}/cluster-roles.yaml", at),
    ]
    assert plan.title == "[Wingman/Day2] Update addon redbull/cluster-roles OCP-version pins"
    parsed = parse_mr_title(plan.title)
    assert parsed is not None and parsed.resource_name == "redbull/cluster-roles"
    # The reach of Edit add-on: every destination that gets the add-on.
    detail = await services.operators.detail("redbull", "cluster-roles")
    every = sorted(d.ref.id for s in detail.scopes for d in s.destinations if d.deployed)
    assert [r.id for r in plan.reach] == every and len(every) == 5
    changed = {i.ref.name: {(c.key, c.before, c.after) for c in i.changes} for i in plan.impact}
    assert changed["ocp4-prep-eyal-site1"] == {
        ("targetRevision", "2.1.5-hotfix", "2.0.0"),
        ("extra", 1, 2),
    }
    assert changed["ocp4-dok-site1"] == {("targetRevision", "2.0.0", "main")}
    assert all(i.effect is Effect.CHANGED for i in plan.impact)
    assert plan.needs_confirmation == sorted(i.ref.id for i in plan.impact)

    notes = "\n".join(plan.notes)
    assert f"{PINS}/{NEW}/ is read by every destination" in notes
    assert f"No destination that gets cluster-roles runs OCP {AHEAD} today" in notes
    assert f"at OCP {OLD} that get cluster-roles" in notes
    assert "go back to the add-on's revision (main)" in notes
    assert "inherit these Sig values" not in notes
    assert plan.notes[-1].startswith("Leaves that are manual-sync")

    assert result.merge_request is not None
    assert set(result.merge_request.labels) == {"wingman", "day2", "update-default"}
    project = await gitlab.get_project("sigs/redbull")
    files = gitlab.snapshot(project.id, result.merge_request.source_branch)
    assert files[f"{PINS}/{AHEAD}/cluster-roles.yaml"] == "targetRevision: 2.1.5-hotfix\n"
    # Edited in place: the comment stays.
    assert files[f"{PINS}/{NEW}/cluster-roles.yaml"] == PIN_TEXT.replace("2.1.5-hotfix", "2.0.0")
    assert yaml.safe_load(files[f"{PINS}/{NEW}/values.yaml"]) == {"extra": 2}
    assert f"{PINS}/{OLD}/cluster-roles.yaml" not in files


async def test_pins_and_the_addons_own_files_change_together(
    services: Day2Services, jane_user: User, by_hand: Commit
) -> None:
    await pinned(by_hand)
    both = TeamDefaultEdit(
        values={"rbac": True},
        pins=PinEdits(remove=(NEW,)),
        last_commit_id=await read_at(services),
    )
    plan = (
        await services.team_default.update(
            "redbull", "cluster-roles", both, jane_user, dry_run=True
        )
    ).plan
    assert [str(c.path) for c in plan.changes] == [
        "operators/cluster-roles/values.yaml",
        f"{PINS}/{NEW}/cluster-roles.yaml",
        f"{PINS}/{NEW}/values.yaml",
    ]
    assert plan.title == (
        "[Wingman/Day2] Update addon redbull/cluster-roles Sig values and OCP-version pins"
    )
    assert plan.notes[0].startswith("Destinations that get cluster-roles from redbull inherit")
    assert any(f"at OCP {NEW} that get cluster-roles" in n for n in plan.notes)
    assert sum("manual-sync" in n for n in plan.notes) == 1
    # Without pins: the edit it was, its title and its one note.
    plain = TeamDefaultEdit(values={"rbac": True})
    alone = (
        await services.team_default.update(
            "redbull", "cluster-roles", plain, jane_user, dry_run=True
        )
    ).plan
    assert alone.title == "[Wingman/Day2] Update addon redbull/cluster-roles Sig values"
    assert len(alone.notes) == 1


async def test_a_pin_is_checked_against_the_chart_repo_the_edit_leaves(
    services: Day2Services, jane_user: User
) -> None:
    moved = partial(
        TeamDefaultEdit,
        keys={
            "repourl": f"{FAKE_GITLAB_URL}/redbull/helm-charts/example-chart.git",
            "targetRevision": None,
        },
    )
    update = partial(
        services.team_default.update, "redbull", "cluster-roles", user=jane_user, dry_run=True
    )
    with pytest.raises(ChangeRefusedError) as raised:
        await update(edit=moved(pins=PinEdits(add=(PinSpec(AHEAD, "2.0.0"),))))
    assert raised.value.details["rule"] == "revision-unknown"
    plan = (await update(edit=moved(pins=PinEdits(add=(PinSpec(AHEAD, "0.1.0"),))))).plan
    assert f"{PINS}/{AHEAD}/cluster-roles.yaml" in [str(c.path) for c in plan.changes]


async def test_each_refusal_of_a_pins_own_mr_holds_here(
    services: Day2Services, jane_user: User, by_hand: Commit
) -> None:
    update = partial(
        services.team_default.update, "redbull", "cluster-roles", user=jane_user, dry_run=True
    )
    for pins, rule in [
        (PinEdits(add=(PinSpec("4.21", "2.0.0"),)), "ocp-version-invalid"),
        (PinEdits(remove=("4.16",)), "ocp-version-invalid"),
        (PinEdits(add=(PinSpec(AHEAD, " "),)), "pin-revision-missing"),
        (PinEdits(add=(PinSpec(AHEAD, "9.9.9"),)), "revision-unknown"),
        (PinEdits(add=(PinSpec(AHEAD, "2.0.0"), PinSpec(AHEAD, "main"))), "pin-duplicate"),
        (PinEdits(add=(PinSpec(NEW, "2.0.0"),), remove=(NEW,)), "pin-duplicate"),
        (PinEdits(change=((NEW, PinChange("2.0.0")), (NEW, PinChange("main")))), "pin-duplicate"),
    ]:
        with pytest.raises(ChangeRefusedError) as raised:
            await update(edit=edit(pins))
        assert raised.value.details["rule"] == rule, pins
    for pins in [PinEdits(remove=(NEW,)), PinEdits(change=((NEW, PinChange("2.0.0")),))]:
        with pytest.raises(ChartNotInstalledError) as unknown:
            await update(edit=edit(pins))
        assert unknown.value.details["rule"] == "pin-unknown"

    await pinned(by_hand)
    with pytest.raises(ChartAlreadyInstalledError) as exists:
        await update(edit=edit(PinEdits(add=(PinSpec(NEW, "2.0.0"),))))
    assert exists.value.details["rule"] == "pin-exists"
    with pytest.raises(ChangeRefusedError) as blank:
        await update(edit=edit(PinEdits(change=((NEW, PinChange(target_revision=" ")),))))
    assert blank.value.details["rule"] == "pin-revision-missing"
    # A layer of values only, emptied: no pin is left.
    await by_hand(FileChange.create(RepoPath(f"{PINS}/{AHEAD}/values.yaml"), "a: 1\n"))
    with pytest.raises(ChangeRefusedError) as empty:
        await update(edit=edit(PinEdits(change=((AHEAD, PinChange(values={})),))))
    assert empty.value.details["rule"] == "pin-empty"


async def test_nothing_to_change_counts_the_pins(
    services: Day2Services, jane_user: User, by_hand: Commit
) -> None:
    await pinned(by_hand)
    update = partial(
        services.team_default.update, "redbull", "cluster-roles", user=jane_user, dry_run=True
    )
    same = PinChange(target_revision="2.1.5-hotfix", values={"extra": 1})
    with pytest.raises(ChangeRefusedError) as raised:
        await update(edit=edit(PinEdits(change=((NEW, same),))))
    assert raised.value.details["rule"] == "no-change"
    # A pin change that changes nothing beside one that does: only the one is written and noted.
    plan = (
        await update(
            edit=edit(PinEdits(change=((NEW, same), (OLD, PinChange(target_revision="main")))))
        )
    ).plan
    assert [str(c.path) for c in plan.changes] == [f"{PINS}/{OLD}/cluster-roles.yaml"]
    assert not any(f"ocp-versions/{NEW}/ is read" in n for n in plan.notes)


async def test_a_pin_deleted_or_changed_since_the_read_conflicts(
    services: Day2Services, jane_user: User, by_hand: Commit
) -> None:
    await pinned(by_hand)
    at = await read_at(services)
    await by_hand(FileChange.delete(RepoPath(f"{PINS}/{OLD}/cluster-roles.yaml")))
    update = partial(services.team_default.update, "redbull", "cluster-roles", user=jane_user)
    with pytest.raises(RevisionConflictError):
        await update(edit=edit(PinEdits(remove=(OLD,)), at), dry_run=True)
    await by_hand(
        FileChange.update(
            RepoPath(f"{PINS}/{NEW}/cluster-roles.yaml"),
            "targetRevision: main\n",
            last_commit_id=None,
        )
    )
    with pytest.raises(RevisionConflictError):
        await confirmed(
            partial(update, edit=edit(PinEdits(change=((NEW, PinChange("2.0.0")),)), at))
        )


async def test_a_fleet_defaults_revision_over_every_pin_is_warned_only_when_pins_change(
    services: Day2Services, jane_user: User, by_hand: Commit
) -> None:
    folder = "defaults/hosted-clusters/cluster-roles"
    await by_hand(
        FileChange.create(RepoPath(f"{folder}/cluster-roles.yaml"), "targetRevision: 2.0.0\n"),
        FileChange.create(RepoPath(f"{folder}/values.yaml"), "{}\n"),
    )
    update = partial(
        services.team_default.update, "redbull", "cluster-roles", user=jane_user, dry_run=True
    )
    rule = Rule.FLEET_PIN_OVERRIDES_OCP_VERSIONS
    plan = (await update(edit=edit(PinEdits(add=(PinSpec(AHEAD, "2.0.0"),))))).plan
    assert [f.path for f in plan.findings if f.rule is rule] == [f"{folder}/cluster-roles.yaml"]
    plan = (await update(edit=TeamDefaultEdit(values={"rbac": True}))).plan
    assert not [f for f in plan.findings if f.rule is rule]


async def test_a_read_only_team_is_refused_before_its_pins_are_checked(
    services: Day2Services, jane_user: User
) -> None:
    with pytest.raises(TeamReadOnlyError):
        await services.team_default.update(
            "orca", "metrics", edit(PinEdits(add=(PinSpec("4.16", ""),))), jane_user
        )
