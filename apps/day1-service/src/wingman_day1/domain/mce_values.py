"""An MCE's ``values.yaml`` as plain JSON values, for Create MCE to start from (ADR-0082).

Helm reads a values file through JSON, so this says what it reads: a key is
a string and a date is its text. YAML that JSON has no value for (binary, a
set, an alias to itself) is refused rather than shown as something else.
"""

from __future__ import annotations

import datetime
import math
from collections.abc import Mapping
from typing import Final

from wingman_day1.domain.cluster_file import load_values
from wingman_day1.domain.errors import InvalidClusterFileError

_MAX_DEPTH: Final = 40
"""Far deeper than any values file; an alias to itself goes on for ever."""


def mce_values(text: str) -> dict[str, object]:
    """The file's values as JSON has them; ``InvalidClusterFileError`` says what is wrong."""
    return {key: _json(value, key, 1) for key, value in load_values(text).items()}


def _json(value: object, where: str, depth: int) -> object:
    if depth > _MAX_DEPTH:
        raise _refused(where, "is nested too deep")
    if isinstance(value, Mapping):
        return {_key(k): _json(v, f"{where}.{_key(k)}", depth + 1) for k, v in value.items()}
    if isinstance(value, list):
        return [_json(v, f"{where}[{n}]", depth + 1) for n, v in enumerate(value)]
    if isinstance(value, datetime.date):  # a datetime is one too
        return value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        raise _refused(where, "is not a finite number")
    if value is None or isinstance(value, str | int | float):
        return value
    raise _refused(where, f"is a {type(value).__name__}")


def _key(key: object) -> str:
    return str(key).lower() if isinstance(key, bool) else str(key)


def _refused(where: str, why: str) -> InvalidClusterFileError:
    return InvalidClusterFileError("a value JSON cannot hold", [f"{where} {why}"])
