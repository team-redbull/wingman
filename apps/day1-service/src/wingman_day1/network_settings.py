"""Day1's settings for other networks (ADR-0081): its export, and the networks it imports.

The names are segments-manager's and the chart's ``networkHandoff`` sets them:

- ``NETWORK_NAME``: this install's network (a DNS label); empty, a single-network install;
- ``NETWORK_SITE_PREFIX``: what this network's cluster and MCE names put before the site
  (``f``: ``ocp4-prod-web-fsite1-a`` under ``sites/site1/``), when it is not in the folder;
- ``NETWORK_EXPORT_ENABLED``: mounts ``GET /export/metrics`` for the bridge to scrape;
- ``NETWORK_EXPORT_TOKEN``: when set, the export needs ``Authorization: Bearer <token>``;
- ``NETWORK_IMPORTS``: a JSON list of the networks to import (``network``, ``url``,
  ``mode``, ``token_file``, ``ca_file``, ``insecure_skip_tls_verify``,
  ``network_label``, ``max_age_seconds``, ``timeout_seconds``; ``mode`` ``file`` reads
  ``file`` instead, a page carried over by hand); an unknown key, a bad or repeated
  name, or this install's own name refuses the start;
- ``NETWORK_IMPORT_INTERVAL_SECONDS``: how often each is read (300);
- ``NETWORK_IMPORT_STALE_AFTER_SECONDS``: an import with no success for longer is stale (1800).
"""

from __future__ import annotations

from typing import Final, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from wingman_day1.domain.handoff.sources import (
    DEFAULT_FILE_MAX_AGE_SECONDS,
    DEFAULT_MAX_AGE_SECONDS,
    DEFAULT_TIMEOUT_SECONDS,
    LABEL_NAME_PATTERN,
    MIN_MAX_AGE_SECONDS,
    NETWORK_NAME_MAX_LENGTH,
    NETWORK_NAME_PATTERN,
    ImportMode,
    ImportSource,
)

SITE_PREFIX_PATTERN: Final = r"^[a-z0-9]*$"
"""Letters and digits: a dash would make the site part of the cluster's own name."""


class NetworkImportSetting(BaseModel):
    """One ``NETWORK_IMPORTS`` entry; an unknown key is refused."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    network: str = Field(pattern=NETWORK_NAME_PATTERN, max_length=NETWORK_NAME_MAX_LENGTH)
    url: str = ""
    mode: Literal["thanos", "direct", "file"] = "thanos"
    file: str = ""
    """``mode`` ``file``'s: the carried page, or the directory holding it alone."""
    token_file: str = ""
    ca_file: str = ""
    insecure_skip_tls_verify: bool = False
    network_label: str = Field(default="network", pattern=LABEL_NAME_PATTERN)
    max_age_seconds: int | None = Field(default=None, ge=MIN_MAX_AGE_SECONDS)
    """Unset: three bridge cycles, or a day for a carried file."""
    timeout_seconds: float = Field(default=DEFAULT_TIMEOUT_SECONDS, gt=0)

    @model_validator(mode="after")
    def _reads_one_thing(self) -> Self:
        """A URL, or a carried file: never both, never neither."""
        if self.mode == "file":
            if not self.file:
                raise ValueError(f"{self.network}: mode file needs file, the carried page")
            unused = [k for k in ("url", "token_file", "ca_file") if getattr(self, k)]
            if unused:
                raise ValueError(f"{self.network}: mode file reads no URL; drop {unused}")
        elif not self.url:
            raise ValueError(f"{self.network}: mode {self.mode} needs url")
        elif self.file:
            raise ValueError(f"{self.network}: file is mode file's; drop it or set the mode")
        return self

    def source(self) -> ImportSource:
        """As the import reads it."""
        by_mode = DEFAULT_FILE_MAX_AGE_SECONDS if self.mode == "file" else DEFAULT_MAX_AGE_SECONDS
        return ImportSource(
            network=self.network,
            url=self.url,
            mode=ImportMode(self.mode),
            file=self.file,
            token_file=self.token_file,
            ca_file=self.ca_file,
            insecure_skip_tls_verify=self.insecure_skip_tls_verify,
            network_label=self.network_label,
            max_age_seconds=self.max_age_seconds or by_mode,
            timeout_seconds=self.timeout_seconds,
        )


class NetworkSettings(BaseSettings):
    """Other networks: off by default, a single-network install behaves as before."""

    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    network_name: str = Field(
        default="", pattern=rf"^$|{NETWORK_NAME_PATTERN}", max_length=NETWORK_NAME_MAX_LENGTH
    )
    network_site_prefix: str = Field(default="", pattern=SITE_PREFIX_PATTERN, max_length=10)
    """What this network's names put before the site, so no two networks share a cluster name."""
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
