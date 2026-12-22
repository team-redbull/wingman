"""Other networks' settings (ADR-0081): segments-manager's names, refused when they cannot work."""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from wingman_day1.domain.handoff.sources import ImportMode
from wingman_day1.network_settings import NetworkSettings

ENTRY = {"network": "network2", "url": "https://thanos.test:9091"}
CARRIED = {"network": "network2", "mode": "file", "file": "/imports/network2"}


def _settings(monkeypatch: pytest.MonkeyPatch, **env: str) -> NetworkSettings:
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    return NetworkSettings()


def test_off_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = _settings(monkeypatch)
    assert (settings.network_name, settings.network_export_enabled, settings.sources()) == (
        "",
        False,
        (),
    )


def test_the_imports_are_read_from_json(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = _settings(
        monkeypatch,
        NETWORK_NAME="network1",
        NETWORK_IMPORTS=json.dumps([{**ENTRY, "mode": "direct", "timeout_seconds": 2.5}]),
    )
    [source] = settings.sources()
    assert (source.network, source.mode, source.timeout_seconds) == (
        "network2",
        ImportMode.DIRECT,
        2.5,
    )
    assert (source.network_label, source.max_age_seconds) == ("network", 900)


def test_a_carried_file_needs_no_url_and_may_be_a_day_old(monkeypatch: pytest.MonkeyPatch) -> None:
    hourly = {**CARRIED, "network": "network3", "max_age_seconds": 3600}
    settings = _settings(monkeypatch, NETWORK_IMPORTS=json.dumps([CARRIED, hourly]))
    first, second = settings.sources()
    assert (first.mode, first.file, first.url) == (ImportMode.FILE, "/imports/network2", "")
    assert (first.max_age_seconds, second.max_age_seconds) == (86_400, 3600)


@pytest.mark.parametrize(
    ("env", "problem"),
    [
        ({"NETWORK_IMPORTS": json.dumps([{**ENTRY, "tokenFile": "/x"}])}, "Extra inputs"),
        ({"NETWORK_IMPORTS": json.dumps([ENTRY, ENTRY])}, "more than once"),
        ({"NETWORK_NAME": "network2", "NETWORK_IMPORTS": json.dumps([ENTRY])}, "own network"),
        ({"NETWORK_IMPORTS": json.dumps([{**ENTRY, "network": "Net_2"}])}, "pattern"),
        ({"NETWORK_IMPORTS": json.dumps([{**ENTRY, "max_age_seconds": 30}])}, "greater than"),
        ({"NETWORK_IMPORTS": json.dumps([{**ENTRY, "mode": "push"}])}, "thanos"),
        ({"NETWORK_IMPORTS": json.dumps([{"network": "network2"}])}, "mode thanos needs url"),
        ({"NETWORK_IMPORTS": json.dumps([{**CARRIED, "file": ""}])}, "needs file"),
        ({"NETWORK_IMPORTS": json.dumps([{**CARRIED, "url": "https://x"}])}, "reads no URL"),
        ({"NETWORK_IMPORTS": json.dumps([{**ENTRY, "file": "/x"}])}, "file is mode file's"),
        ({"NETWORK_NAME": "-bad-"}, "pattern"),
        ({"NETWORK_SITE_PREFIX": "f-"}, "pattern"),
        ({"NETWORK_IMPORT_STALE_AFTER_SECONDS": "10"}, "greater than"),
    ],
)
def test_a_configuration_that_cannot_work_refuses_the_start(
    monkeypatch: pytest.MonkeyPatch, env: dict[str, str], problem: str
) -> None:
    with pytest.raises(ValidationError, match=problem):
        _settings(monkeypatch, **env)
