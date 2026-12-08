"""day1's app entry, the image's command (``apps/day1-service/Dockerfile``).

    uvicorn wingman_day1.main:app --port 8001

``app`` is built on first access (PEP 562), so importing this module reads no
settings. The composition root, the only code that builds adapters and wires
the use cases, is :mod:`wingman_day1.composition`.
"""

from __future__ import annotations

from fastapi import FastAPI

from wingman_day1.composition.app import create_app

_app: FastAPI | None = None


def __getattr__(name: str) -> FastAPI:
    """``wingman_day1.main:app``, built from the environment on first access."""
    global _app
    if name != "app":
        raise AttributeError(name)
    if _app is None:
        _app = create_app()
    return _app
