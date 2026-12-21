"""Day1's settings for other networks (ADR-0081): its export, and the networks it imports.

The names are segments-manager's and the chart's ``networkHandoff`` sets them:

- ``NETWORK_NAME``: this install's network (a DNS label); empty, a single-network install;
- ``NETWORK_EXPORT_ENABLED``: mounts ``GET /export/metrics`` for the bridge to scrape;
- ``NETWORK_EXPORT_TOKEN``: when set, the export needs ``Authorization: Bearer <token>``;
- ``NETWORK_IMPORTS``: a JSON list of the networks to import (``network``, ``url``,
  ``mode``, ``token_file``, ``ca_file``, ``insecure_skip_tls_verify``,
  ``network_label``, ``max_age_seconds``, ``timeout_seconds``); an unknown key, a bad
  or repeated name, or this install's own name refuses the start;
- ``NETWORK_IMPORT_INTERVAL_SECONDS``: how often each is read (300);
- ``NETWORK_IMPORT_STALE_AFTER_SECONDS``: an import with no success for longer is stale (1800).
"""

from __future__ import annotations

from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from wingman_day1.domain.handoff.sources import (
    DEFAULT_MAX_AGE_SECONDS,
    DEFAULT_TIMEOUT_SECONDS,
    LABEL_NAME_PATTERN,
    MIN_MAX_AGE_SECONDS,
    NETWORK_NAME_MAX_LENGTH,
    NETWORK_NAME_PATTERN,
    ImportMode,
    ImportSource,
)


class NetworkImportSetting(BaseModel):
    """One ``NETWORK_IMPORTS`` entry; an unknown key is refused."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    network: str = Field(pattern=NETWORK_NAME_PATTERN, max_length=NETWORK_NAME_MAX_LENGTH)
    url: str = Field(min_length=1)
    mode: Literal["thanos", "direct"] = "thanos"
    token_file: str = ""
    ca_file: str = ""
    insecure_skip_tls_verify: bool = False
    network_label: str = Field(default="network", pattern=LABEL_NAME_PATTERN)
    max_age_seconds: int = Field(default=DEFAULT_MAX_AGE_SECONDS, ge=MIN_MAX_AGE_SECONDS)
    timeout_seconds: float = Field(default=DEFAULT_TIMEOUT_SECONDS, gt=0)

    def source(self) -> ImportSource:
        """As the import reads it."""
        return ImportSource(
            network=self.network,
            url=self.url,
            mode=ImportMode(self.mode),
            token_file=self.token_file,
            ca_file=self.ca_file,
            insecure_skip_tls_verify=self.insecure_skip_tls_verify,
            network_label=self.network_label,
            max_age_seconds=self.max_age_seconds,
            timeout_seconds=self.timeout_seconds,
        )


class NetworkSettings(BaseSettings):
    """Other networks: off by default, a single-network install behaves as before."""

    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    network_name: str = Field(
        default="", pattern=rf"^$|{NETWORK_NAME_PATTERN}", max_length=NETWORK_NAME_MAX_LENGTH
    )
    network_export_enabled: bool = False
    network_export_token: SecretStr = SecretStr("")
    network_imports: list[NetworkImportSetting] = Field(default_factory=list)
    network_import_interval_seconds: float = Field(default=300.0, ge=30, le=3600)
    network_import_stale_after_seconds: int = Field(default=1800, ge=60)

    @model_validator(mode="after")
    def _imports_are_other_networks(self) -> Self:
        """Each import once, and never this install's own network."""
        names = [entry.network for entry in self.network_imports]
        twice = sorted({name for name in names if names.count(name) > 1})
        if twice:
            raise ValueError(f"NETWORK_IMPORTS lists {twice} more than once")
        if self.network_name and self.network_name in names:
            raise ValueError(
                f"NETWORK_IMPORTS imports {self.network_name!r}, which is NETWORK_NAME, "
                "this install's own network"
            )
        return self

    def sources(self) -> tuple[ImportSource, ...]:
        """The networks to import, in the order configured."""
        return tuple(entry.source() for entry in self.network_imports)
