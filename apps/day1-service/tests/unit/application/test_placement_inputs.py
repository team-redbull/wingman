"""Placement's inputs read from text: a new file's added lines, its mador, the needs (ADR-0050)."""

from __future__ import annotations

import pytest

from wingman_core.domain.git import FileDiff, RepoPath
from wingman_day1.api.v1.placement import parse_needs
from wingman_day1.application.placement_inputs import added_text, file_needs, mador_of, preset_needs

DELL, HP = "dell-r660-site1-128c-1024gb-5tb", "hp-gen11-site1-64c"


def test_a_new_files_text_comes_from_its_added_lines() -> None:
    diff = FileDiff(
        old_path=RepoPath("x.yaml"),
        new_path=RepoPath("x.yaml"),
        new_file=True,
        deleted_file=False,
        renamed_file=False,
        diff=(
            '@@ -0,0 +1,3 @@\n+owner:\n+  mador: "0042"\n+mastertag: 4.18.56\n'
            "\\ No newline at end of file\n"
        ),
    )
    assert added_text(diff) == 'owner:\n  mador: "0042"\nmastertag: 4.18.56\n'
    assert mador_of(added_text(diff)) == "0042"


@pytest.mark.parametrize(
    ("content", "mador"),
    [
        ('owner:\n  mador: "7"\n', "7"),
        ("owner:\n  mador: 7\n", "7"),
        ("owner:\n  merkaz: '1'\n", None),
        ("mastertag: 4.18.56\n", None),
        ("owner: [\n", None),
    ],
)
def test_a_files_mador(content: str, mador: str | None) -> None:
    assert mador_of(content) == mador


def test_needs_from_the_query_the_flavor_and_the_file() -> None:
    assert parse_needs(["", f"{DELL}:2", f"{HP}:1"]) == [(DELL, 2), (HP, 1)]
    assert parse_needs([""]) == []
    presets = [
        {"infra_env": DELL, "replicas": 3},
        {"infra_env": HP},
        {"replicas": 2},
        {"infra_env": " ", "replicas": 1},
        "not a nodepool",
    ]
    # A flavor's older preset replicas are where the form starts, else the template's 2;
    # its nodepool_ratio is never read (ADR-0040's 2026-12-03 amendment)
    assert preset_needs(presets) == [(DELL, 3), (HP, 2)]
    assert preset_needs(None) == []
    content = (
        f"nodepool:\n  - infraEnvName: {DELL}\n    replicas: 3\n"
        f"  - infraEnvName: {HP}\n    replicas: 2\n  - infraEnvName: {HP}\n"
    )
    assert file_needs(content) == [(DELL, 3), (HP, 2)]
    assert file_needs("nodepool: [\n") == []
