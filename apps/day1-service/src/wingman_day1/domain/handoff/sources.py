"""Where this install reads another network's export from (ADR-0081): one ``NETWORK_IMPORTS`` entry.

The keys are segments-manager's (its PR #6) and server-scan's: a network is a
DNS label, the name the bridge puts in ``network="<name>"``.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Final

NETWORK_NAME_PATTERN: Final = r"^[a-z0-9]([-a-z0-9]*[a-z0-9])?$"
NETWORK_NAME_MAX_LENGTH: Final = 63
LABEL_NAME_PATTERN: Final = r"^[a-zA-Z_][a-zA-Z0-9_]*$"
DEFAULT_MAX_AGE_SECONDS: Final = 900
"""Three bridge cycles of about 5 minutes."""
DEFAULT_FILE_MAX_AGE_SECONDS: Final = 86_400
"""A day: a file carried by hand comes far less often than the bridge's scrapes."""
MIN_MAX_AGE_SECONDS: Final = 60
DEFAULT_TIMEOUT_SECONDS: Final = 60.0


class ImportMode(StrEnum):
    """How the series are read."""

    THANOS = "thanos"
    """``url`` is the Thanos querier (or a Prometheus) holding the forwarded series."""
    DIRECT = "direct"
    """``url`` is the other install's ``/export/metrics`` itself (tests, or a reachable network)."""
    FILE = "file"
    """``file`` is that page, carried over by hand: no route between the networks is needed."""


class ImportReadError(Exception):
    """The series could not be read (HTTP, TLS, no file, a bad answer): the copy stays."""


@dataclass(frozen=True, slots=True)
class ImportSource:
    """One other network this install imports."""

    network: str
    url: str = ""
    mode: ImportMode = ImportMode.THANOS
    file: str = ""
    """``FILE``'s page, or the directory holding it alone (a mounted ConfigMap)."""
    token_file: str = ""
    ca_file: str = ""
    insecure_skip_tls_verify: bool = False
    network_label: str = "network"
    max_age_seconds: int = DEFAULT_MAX_AGE_SECONDS
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS
