"""The app entry, ``wingman_day1.main:app`` (the image's command), built once from the settings."""

from __future__ import annotations

import pytest
from fastapi import FastAPI

import wingman_day1.main as main

DEV_SECRET = "d" * 40


def test_the_module_builds_app_once_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in {
        "WINGMAN_ENVIRONMENT": "development",
        "WINGMAN_GIT_BACKEND": "fake",
        "JWT_SECRET_KEY": "j" * 40,
        "DAY1_GITLAB_PROJECT_ID": "gitops-day1/platform-config",
        "SPECS_GITLAB_PROJECT_ID": "wingman/cluster-specs",
        "DEV_AUTH_ENABLED": "true",
        "DEV_AUTH_SECRET": DEV_SECRET,
    }.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(main, "_app", None)
    built = main.app
    assert isinstance(built, FastAPI)
    assert main.app is built
    with pytest.raises(AttributeError):
        _ = main.application
