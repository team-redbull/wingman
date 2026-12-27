"""Day1's settings: the only place day1 reads its environment.

The GitLab connection, session tokens and runtime come from
``wingman_core.settings``; this adds what only day1 needs. Environment
variable names are the legacy service's where the meaning is unchanged, so
the chart's ConfigMap keeps working. Settings fail closed (ADR-0009): a
configuration that would let anyone in, or let nobody in, refuses to start.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Final, Self
from urllib.parse import urlsplit

from pydantic import AliasChoices, AnyHttpUrl, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from wingman_core.domain.git import RepoPath
from wingman_core.settings import Environment, RuntimeSettings
from wingman_day1.domain.cluster_file import WorkflowKeys
from wingman_day1.domain.excluded_agent_labels import parse as parse_agent_labels
from wingman_day1.domain.excluded_agent_labels import setting_problems as agent_label_problems
from wingman_day1.domain.kv_flavor import DEFAULT_KV_FLAVOR
from wingman_day1.domain.quick_links_generated import (
    DEFAULT_ARGOCD_TEMPLATE,
    DEFAULT_CONSOLE_TEMPLATE,
    template_problems,
)
from wingman_day1.domain.site_zones import DEFAULT_ZONES, parse_zones, zones_problems
from wingman_day1.domain.site_zones import SETTING as ZONES_SETTING

MIN_DEV_AUTH_SECRET_LENGTH: Final = 32
_DNS_LABEL: Final = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
_DOMAIN: Final = re.compile(
    r"^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$"
)


def tls_verify(value: str) -> bool | str:
    """``true``/``false``, or a path to a CA bundle (the legacy ``*_SSL_VERIFY`` format)."""
    lowered = value.strip().lower()
    if lowered in ("true", "1", "yes", ""):
        return True
    if lowered in ("false", "0", "no"):
        return False
    return value.strip()


class Day1Settings(BaseSettings):
    """Everything day1-specific. Environment variable names are the field names, upper-cased."""

    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    # ── The two projects (numeric id or group/project path) ──────────────────
    day1_gitlab_project_id: str = Field(min_length=1)
    specs_gitlab_project_id: str = Field(min_length=1)
    specs_root_path: str = "specs"

    # ── How a cluster file name becomes the chart's clusterName (ADR-0015) ───
    # Production strips "ocp4-" (ocp4-prod-x-site1 in hcp-prod-x-site1);
    # the GitHub sandbox keeps the whole stem: set it to "" there. The chart
    # sets it from day1.clusterNameStripPrefix; the legacy MCE_CLUSTER_NAME_PREFIX
    # is still accepted for the same value.
    day1_cluster_name_strip_prefix: str = Field(
        default="ocp4-",
        validation_alias=AliasChoices("DAY1_CLUSTER_NAME_STRIP_PREFIX", "MCE_CLUSTER_NAME_PREFIX"),
    )

    # ── Cache (ADR-0011): seconds, never longer than a minute ────────────────
    day1_cache_ttl_seconds: float = Field(default=30.0, gt=0, le=60)

    # ── Day2 service (addon drift) ───────────────────────────────────────────
    day2_service_url: AnyHttpUrl = AnyHttpUrl("http://wingman-day2:8002")
    day2_timeout_seconds: float = Field(default=5.0, gt=0, le=60)

    # ── OpenShift OAuth (login) ──────────────────────────────────────────────
    openshift_oauth_host: str = ""
    openshift_api_host: str = ""
    openshift_oauth_client_id: str = ""
    openshift_oauth_client_secret: SecretStr = SecretStr("")
    openshift_oauth_redirect_uri: str = ""
    openshift_ssl_verify: str = "true"
    openshift_timeout_seconds: float = Field(default=10.0, gt=0, le=60)

    # ── Dev login (local and minikube only) ──────────────────────────────────
    dev_auth_enabled: bool = False
    dev_auth_secret: SecretStr = SecretStr("")

    # ── GitLab webhook (cache invalidation); empty secret = endpoint off ─────
    gitlab_webhook_secret: SecretStr = SecretStr("")

    # ── Live cluster status from the MCE hubs (off by default) ───────────────
    cluster_status_enabled: bool = False
    mce_api_domain: str = ""
    mce_tokens_file: Path = Path("/etc/wingman/mce-tokens/tokens")
    mce_ssl_verify: str = "true"
    mce_infraenv_namespace: str = ""
    mce_infraenv_cache_seconds: float = Field(default=600.0, ge=0, le=86400)
    """How long a hub's InfraEnv list is kept (ADR-0040); they rarely change. 0: not kept."""
    mce_timeout_seconds: float = Field(default=10.0, gt=0, le=60)

    # ── A site's zones where the MCEs are not read (ADR-0072, 2026-12-02) ────
    # Comma-separated zones of the naming convention (az<n>): every site's,
    # the architecture's three AZs by default. Where live status is off (or an
    # MCE cannot be read) a node type's NodePools are spread over them, plus
    # any other zone the day1 repo shows on the site (its seeds, KV clusters,
    # InfraEnv names). Empty: the repo's zones alone.
    day1_default_zones: str = ",".join(DEFAULT_ZONES)

    # ── The KV clusters' flavor (ADR-0069's 2026-12-19 amendment) ────────────
    # Create KV cluster builds the new file from the flavor of this name (its
    # newest version: what it declares, its add-ons, its header) and the model
    # KV cluster gives only the rest. No flavor of that name: the model alone,
    # as before, and the dialog says so.
    day1_kv_flavor: str = DEFAULT_KV_FLAVOR

    # ── Live status stream ───────────────────────────────────────────────────
    day1_status_poll_seconds: float = Field(default=30.0, ge=5, le=600)

    # ── server-scan and the workflows orchestrator (ADR-0038, ADR-0042) ──────
    # The orchestrator is required in production: a create starts its
    # provision-cluster workflow, and uninstall, upgrades, Scale and adding
    # servers start its others. In development and tests an empty
    # WORKFLOWS_API_URL starts creates on an in-memory provision-cluster.
    # server-scan is optional: empty, the routes that need it answer 501.
    # DAY1_FAKE_FLEET replaces both with fakes, in development only.
    server_scan_url: str = ""
    server_scan_ui_url: str = ""
    server_scan_token: SecretStr = SecretStr("")
    server_scan_ssl_verify: str = "true"
    server_scan_timeout_seconds: float = Field(default=10.0, gt=0, le=60)
    workflows_api_url: str = ""
    workflows_ssl_verify: str = "true"
    workflows_timeout_seconds: float = Field(default=10.0, gt=0, le=60)
    day1_fake_fleet: bool = False

    # ── Upgrades through the upgrade-cluster workflow (ADR-0055) ─────────────
    # Off by default. On: the cluster page starts the platform's upgrade-cluster
    # workflow, shows its run and sends its decisions, and while it is on an edit
    # may not change mastertag or a workertag, nor add pausedUntil. Needs
    # WORKFLOWS_API_URL (or DAY1_FAKE_FLEET in development). The targets read
    # waits for a short run the orchestrator waits up to 60 s for: its own timeout.
    day1_upgrades: bool = False
    workflows_targets_timeout_seconds: float = Field(default=65.0, gt=0, le=120)

    # ── Inventory Management: adding servers (ADR-0057; off by default) ──────
    # true: admins add servers to an MCE's InfraEnv pool by starting the
    # platform's add-server-to-mce workflow; needs WORKFLOWS_API_URL (or
    # DAY1_FAKE_FLEET in development). The page itself needs SERVER_SCAN_URL.
    day1_add_servers: bool = False

    # ── Creating MCEs and adding their nodes (ADR-0082; both off by default) ─
    # DAY1_CREATE_MCES: admins create a Customer MCE by starting the platform's
    # create-upi-cluster workflow. DAY1_ADD_MCE_NODES: admins join a server to an
    # MCE's or a seed's own cluster by starting add-server-to-upi. Each needs
    # WORKFLOWS_API_URL (or DAY1_FAKE_FLEET in development) and the platform's
    # workers: one on the hub to create, one in every MCE or seed to add a node.
    day1_create_mces: bool = False
    day1_add_mce_nodes: bool = False

    # ── Scaling NodePools through the update-nodepool workflow (ADR-0062) ────
    # On by default since 3.53.0, wherever the orchestrator is: Scale is on
    # with WORKFLOWS_API_URL (or DAY1_FAKE_FLEET in development) and off
    # without it, whatever this says (scale_nodepools); false turns it off.
    # On: an admin scales a cluster's NodePools from its Nodes tab by starting
    # the platform's update-nodepool workflow (it commits the replicas to day1
    # main and syncs Argo CD itself), and no Wingman merge request changes an
    # existing NodePool's replicas: an edit that does is refused, a flavor's
    # sync leaves them out.
    day1_scale_nodepools: bool = True

    # ── A nodepool that draws from several InfraEnvs (ADR-0064) ──────────────
    # Off by default. On: the create form and the flavor editor let a nodepool
    # draw Agents from more InfraEnvs than its own (additionalInfraEnvNames),
    # and an edit may change that list. Needs a hostedclusters-setup chart that
    # renders the key and a specs-project template that writes it; off, Wingman
    # never writes the key and an edit leaves it as it is.
    day1_multi_infraenv_nodepools: bool = False

    # ── Agent labels every NodePool excludes (ADR-0065) ──────────────────────
    # Comma-separated Agent label keys, empty by default: herzi's label for
    # used Agents, redbull.io/claimed and nothing else (herzi refuses to grow
    # the pool of a NodePool that excludes any other key). Every agent
    # nodepool Wingman creates excludes Agents that carry one
    # (excludeAgentLabels, a DoesNotExist each); an existing cluster takes them
    # through its own merge request. Needs a hostedclusters-setup chart that
    # renders the key (its approved change), a specs-project template that
    # writes it, and herzi v2.0.1 or later (docs/upgrade/3.75.0-to-3.75.1.md).
    # They are also the keys placement and Inventory treat as used; empty,
    # herzi's label is (WorkflowKeys.used_agent_labels).
    day1_excluded_agent_labels: str = ""

    # ── A node type off the naming convention, split by zone label (ADR-0073) ─
    # Off by default. On, with live status: an InfraEnv named per hardware type
    # (no zone in its name) is a node type whose zones are the
    # topology.kubernetes.io/zone values its Agents carry, one NodePool each
    # on that InfraEnv, selecting its zone's Agents (matchAgentLabels) and named
    # <InfraEnv>-<zone>[-<suffix>]. Needs hostedclusters-setup patch 0003 and a
    # specs-project template that writes match_agent_labels. herzi v2.0.1 refuses
    # such a NodePool's selector: keep it off where herzi refills the pools
    # (docs/upgrade/3.73-to-3.74.md). Off: such an InfraEnv is one NodePool.
    day1_zone_label_split: bool = False

    # ── MCE placement (ADR-0050): always on; this needs the hubs ─────────────
    # The cost of one hosted control plane: with CLUSTER_STATUS_ENABLED, an MCE
    # is offered for a new cluster only with at least this many free pods
    # (allocatable less in use) on its workers (masters, infra nodes, tainted,
    # cordoned or NotReady nodes left out). Without it, not checked.
    placement_min_free_pods: int = Field(default=70, ge=0, le=100_000)

    # ── segments-manager: a cluster's EPG, checked against Git (ADR-0039) ────
    # Off by default. SEGMENTS_MANAGER_URL is its API (reads need no token);
    # day1 only reads one segment, never writes. SEGMENTS_MANAGER_UI_URL is
    # where the cluster page's links point (default: the API's URL). Empty
    # both: no EPG and no link. DAY1_FAKE_FLEET replaces it with a fake.
    segments_manager_url: str = ""
    segments_manager_ui_url: str = ""
    segments_manager_ssl_verify: str = "true"
    segments_manager_timeout_seconds: float = Field(default=5.0, gt=0, le=60)

    # ── Quick Links: the launcher page (ADR-0052; admins only) ───────────────
    # A card per cluster opens its ArgoCD, with its console beside it: the hub
    # Wingman runs on (QUICK_LINKS_HUB_NAME; empty: none) and every MCE of the
    # day1 repo, at the URL templates in their domain (QUICK_LINKS_DOMAIN, else
    # MCE_API_DOMAIN; the hub's: QUICK_LINKS_HUB_DOMAIN, else that). The team's
    # links, and the addresses of a cluster that does not follow the templates,
    # are the links file (a ConfigMap; re-read on every page load). Wingman
    # only lists the links: it never calls them.
    quick_links_file: Path = Path("/etc/wingman/quick-links/links.yaml")
    quick_links_hub_name: str = ""
    quick_links_hub_domain: str = ""
    quick_links_domain: str = ""
    quick_links_argocd_url_template: str = DEFAULT_ARGOCD_TEMPLATE
    quick_links_console_url_template: str = DEFAULT_CONSOLE_TEMPLATE

    @field_validator("specs_root_path")
    @classmethod
    def _specs_root_is_a_repo_path(cls, value: str) -> str:
        RepoPath(value)
        return value

    @field_validator("day1_cluster_name_strip_prefix")
    @classmethod
    def _prefix_is_a_name_prefix(cls, value: str) -> str:
        if value and (not value.endswith("-") or not value[:-1].replace("-", "").isalnum()):
            raise ValueError("DAY1_CLUSTER_NAME_STRIP_PREFIX must be empty or like 'ocp4-'")
        return value

    @field_validator(
        "server_scan_url",
        "server_scan_ui_url",
        "workflows_api_url",
        "segments_manager_url",
        "segments_manager_ui_url",
    )
    @classmethod
    def _empty_or_an_http_url(cls, value: str) -> str:
        value = value.strip().rstrip("/")
        parts = urlsplit(value)
        if value and (parts.scheme not in ("http", "https") or not parts.netloc):
            raise ValueError(f"{value!r} must be empty or an http(s):// URL")
        return value

    @field_validator("day1_default_zones")
    @classmethod
    def _convention_zones(cls, value: str) -> str:
        if problems := zones_problems(parse_zones(value)):
            raise ValueError(f"{ZONES_SETTING}: {'; '.join(problems)}")
        return value

    @field_validator("day1_kv_flavor")
    @classmethod
    def _flavor_name(cls, value: str) -> str:
        if not _DNS_LABEL.match(value):
            raise ValueError(f"DAY1_KV_FLAVOR: {value!r} is no flavor name (a DNS-1123 label)")
        return value

    @property
    def default_zones(self) -> tuple[str, ...]:
        """``DAY1_DEFAULT_ZONES`` as zones."""
        return parse_zones(self.day1_default_zones)

    @field_validator("day1_excluded_agent_labels")
    @classmethod
    def _agent_label_keys(cls, value: str) -> str:
        if problems := agent_label_problems(parse_agent_labels(value)):
            raise ValueError(f"DAY1_EXCLUDED_AGENT_LABELS: {'; '.join(problems)}")
        return value

    def workflow_keys(self) -> WorkflowKeys:
        """What this deployment lets an edit change, and the Agent labels its NodePools exclude."""
        return WorkflowKeys(
            self.day1_upgrades,
            self.scale_nodepools,
            self.day1_multi_infraenv_nodepools,
            parse_agent_labels(self.day1_excluded_agent_labels),
            self.day1_zone_label_split,
        )

    @field_validator("quick_links_hub_name")
    @classmethod
    def _hub_is_a_cluster_name(cls, value: str) -> str:
        value = value.strip()
        if value and not _DNS_LABEL.match(value):
            raise ValueError("QUICK_LINKS_HUB_NAME must be empty or a cluster name (a DNS label)")
        return value

    @field_validator("quick_links_hub_domain", "quick_links_domain")
    @classmethod
    def _empty_or_a_domain(cls, value: str) -> str:
        value = value.strip().strip(".")
        if value and not _DOMAIN.match(value):
            raise ValueError(f"{value!r} must be empty or a domain such as example.internal")
        return value

    @field_validator("quick_links_argocd_url_template", "quick_links_console_url_template")
    @classmethod
    def _a_url_template(cls, value: str) -> str:
        value = value.strip()
        if problems := template_problems(value):
            raise ValueError("; ".join(problems))
        return value

    @model_validator(mode="after")
    def _uninstall_has_server_scan(self) -> Self:
        """The uninstall reads the server from server-scan first; without it, it cannot run."""
        if self.workflows_api_url and not self.server_scan_url and not self.day1_fake_fleet:
            raise ValueError(
                "WORKFLOWS_API_URL needs SERVER_SCAN_URL: an uninstall checks the server "
                "in server-scan before it starts"
            )
        return self

    @model_validator(mode="after")
    def _upgrades_have_an_orchestrator(self) -> Self:
        """The upgrade is the orchestrator's workflow; without it no upgrade could start."""
        if self.day1_upgrades and not self.workflows_api_url and not self.day1_fake_fleet:
            raise ValueError(
                "DAY1_UPGRADES=true needs WORKFLOWS_API_URL: upgrades start the "
                "upgrade-cluster workflow there"
            )
        return self

    @model_validator(mode="after")
    def _adding_servers_has_an_orchestrator(self) -> Self:
        """Adding servers starts add-server-to-mce; without the orchestrator none could start."""
        if self.day1_add_servers and not self.workflows_api_url and not self.day1_fake_fleet:
            raise ValueError(
                "DAY1_ADD_SERVERS=true needs WORKFLOWS_API_URL: adding servers starts the "
                "add-server-to-mce workflow there"
            )
        return self

    @model_validator(mode="after")
    def _mce_workflows_have_an_orchestrator(self) -> Self:
        """Both are the orchestrator's workflows; without it neither could start (ADR-0082)."""
        if self.workflows_api_url or self.day1_fake_fleet:
            return self
        for on, name, what in (
            (self.day1_create_mces, "DAY1_CREATE_MCES", "a create starts create-upi-cluster"),
            (self.day1_add_mce_nodes, "DAY1_ADD_MCE_NODES", "a node starts add-server-to-upi"),
        ):
            if on:
                raise ValueError(f"{name}=true needs WORKFLOWS_API_URL: {what} there")
        return self

    @model_validator(mode="after")
    def _login_is_possible_and_safe(self) -> Self:
        """Dev login needs a strong secret; without it, OpenShift OAuth must be complete."""
        if self.dev_auth_enabled:
            if len(self.dev_auth_secret.get_secret_value()) < MIN_DEV_AUTH_SECRET_LENGTH:
                raise ValueError(
                    "DEV_AUTH_ENABLED=true needs DEV_AUTH_SECRET of at least "
                    f"{MIN_DEV_AUTH_SECRET_LENGTH} characters: without it anyone can mint "
                    "an admin session"
                )
            return self
        missing = [
            name
            for name, value in (
                ("OPENSHIFT_API_HOST", self.openshift_api_host),
                ("OPENSHIFT_OAUTH_CLIENT_ID", self.openshift_oauth_client_id),
                (
                    "OPENSHIFT_OAUTH_CLIENT_SECRET",
                    self.openshift_oauth_client_secret.get_secret_value(),
                ),
                ("OPENSHIFT_OAUTH_REDIRECT_URI", self.openshift_oauth_redirect_uri),
            )
            if not value.strip()
        ]
        if missing:
            raise ValueError(
                "nobody could log in: set " + ", ".join(missing) + " (OpenShift OAuth), "
                "or DEV_AUTH_ENABLED=true with a DEV_AUTH_SECRET for local use"
            )
        return self

    @property
    def scale_nodepools(self) -> bool:
        """Scale is on: ``DAY1_SCALE_NODEPOOLS`` (true by default) and an orchestrator (ADR-0062).

        Without ``WORKFLOWS_API_URL`` (or ``DAY1_FAKE_FLEET`` in development) no scale could
        start, so there is none, and an edit may change replicas.
        """
        return self.day1_scale_nodepools and bool(self.workflows_api_url or self.day1_fake_fleet)

    @property
    def openshift_tls_verify(self) -> bool | str:
        """``OPENSHIFT_SSL_VERIFY`` parsed."""
        return tls_verify(self.openshift_ssl_verify)

    @property
    def mce_tls_verify(self) -> bool | str:
        """``MCE_SSL_VERIFY`` parsed."""
        return tls_verify(self.mce_ssl_verify)

    @property
    def server_scan_tls_verify(self) -> bool | str:
        """``SERVER_SCAN_SSL_VERIFY`` parsed."""
        return tls_verify(self.server_scan_ssl_verify)

    @property
    def workflows_tls_verify(self) -> bool | str:
        """``WORKFLOWS_SSL_VERIFY`` parsed."""
        return tls_verify(self.workflows_ssl_verify)

    @property
    def segments_manager_tls_verify(self) -> bool | str:
        """``SEGMENTS_MANAGER_SSL_VERIFY`` parsed."""
        return tls_verify(self.segments_manager_ssl_verify)

    @property
    def server_scan_ui_base(self) -> str:
        """Where node links and the sidebar's link point: ``SERVER_SCAN_UI_URL``, else the API's."""
        return self.server_scan_ui_url or self.server_scan_url

    @property
    def segments_manager_ui_base(self) -> str:
        """Where the cluster page's links point: ``SEGMENTS_MANAGER_UI_URL``, else the API's URL."""
        return self.segments_manager_ui_url or self.segments_manager_url

    @property
    def quick_links_mce_domain(self) -> str:
        """The MCEs' domain on Quick Links: ``QUICK_LINKS_DOMAIN``, else ``MCE_API_DOMAIN``."""
        return self.quick_links_domain or self.mce_api_domain.strip().strip(".")

    @property
    def quick_links_hub_base_domain(self) -> str:
        """The hub's domain on Quick Links: ``QUICK_LINKS_HUB_DOMAIN``, else the MCEs'."""
        return self.quick_links_hub_domain or self.quick_links_mce_domain


def check_runtime(settings: Day1Settings, runtime: RuntimeSettings) -> None:
    """Refuse the fake fleet outside development, and production without the orchestrator.

    ADR-0009, ADR-0042. The fake fleet invents servers, segments and EPGs, and pretends to
    uninstall servers; anywhere but a developer's machine that would show
    nodes and networks that do not exist. A create starts the orchestrator's
    provision-cluster workflow, the only way Wingman creates a cluster: in
    production there is no create without it.
    """
    if settings.day1_fake_fleet and runtime.environment is not Environment.DEVELOPMENT:
        raise ValueError(
            "DAY1_FAKE_FLEET=true is refused unless WINGMAN_ENVIRONMENT=development "
            f"(it is {runtime.environment.value})"
        )
    if runtime.environment is Environment.PRODUCTION and not settings.workflows_api_url:
        raise ValueError(
            "WORKFLOWS_API_URL is required: a create starts the platform's provision-cluster "
            "workflow there (ADR-0042). Only WINGMAN_ENVIRONMENT=development runs without it."
        )
