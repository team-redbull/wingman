"""Quick Links' generated cards: the hub Wingman runs on, and every MCE by site (ADR-0052).

Each card opens the cluster's ArgoCD
(``openshift-gitops-server-openshift-gitops.apps.<cluster>.<domain>``) and
has its console beside it. The URL patterns are settings
(:class:`UrlTemplates`); a cluster whose addresses differ gets its own in the
links file's ``clusters`` map (:mod:`wingman_day1.domain.quick_links`).
"""

from __future__ import annotations

import string
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Final

from wingman_core.domain.release_tags import without_arch
from wingman_day1.domain.quick_links import (
    DEFAULT_COLUMNS,
    Card,
    CardLink,
    ClusterOverride,
    Section,
    is_http_url,
)

ARGOCD_ICON: Final = "argocd"
ARGOCD_LABEL: Final = "ArgoCD"
CONSOLE_LABEL: Final = "Console"

DEFAULT_ARGOCD_TEMPLATE: Final = (
    "https://openshift-gitops-server-openshift-gitops.apps.{cluster}.{domain}"
)
DEFAULT_CONSOLE_TEMPLATE: Final = "https://console-openshift-console.apps.{cluster}.{domain}"
PLACEHOLDERS: Final = frozenset({"cluster", "domain"})


def template_problems(template: str) -> list[str]:
    """Why ``template`` cannot be a cluster's URL pattern; empty when it can."""
    try:
        names = {name for _, name, _, _ in string.Formatter().parse(template) if name is not None}
    except ValueError as exc:
        return [f"{template!r} is not a pattern: {exc}"]
    problems: list[str] = []
    if "cluster" not in names:
        problems.append(f"{template!r} must contain {{cluster}}")
    if unknown := sorted(names - PLACEHOLDERS):
        problems.append(
            f"{template!r} may only use {{cluster}} and {{domain}}, not "
            + ", ".join("{" + name + "}" for name in unknown)
        )
    if not problems and not is_http_url(render(template, cluster="c", domain="example.internal")):
        problems.append(f"{template!r} must make an http(s) URL with a host")
    return problems


def render(template: str, *, cluster: str, domain: str) -> str:
    """The URL ``template`` makes for ``cluster`` in ``domain``."""
    return template.format_map({"cluster": cluster, "domain": domain})


def needs_domain(template: str) -> bool:
    """Whether ``template`` uses ``{domain}``."""
    return "{domain}" in template


@dataclass(frozen=True, slots=True)
class UrlTemplates:
    """Where a cluster's ArgoCD and console are, from its name and domain."""

    argocd: str = DEFAULT_ARGOCD_TEMPLATE
    console: str = DEFAULT_CONSOLE_TEMPLATE


@dataclass(frozen=True, slots=True)
class GeneratedLinks:
    """What the generated cards are made from (Wingman's settings)."""

    hub: str | None
    """The hub Wingman runs on (``QUICK_LINKS_HUB_NAME``); ``None``: no hub card."""
    hub_domain: str
    domain: str
    """The MCEs' domain: ``QUICK_LINKS_DOMAIN``, else ``MCE_API_DOMAIN``."""
    templates: UrlTemplates = field(default_factory=UrlTemplates)


@dataclass(frozen=True, slots=True)
class MceInfo:
    """An MCE folder of the day1 repo, as much as a card says of it."""

    site: str
    name: str
    hub_version: str | None = None
    cluster_count: int | None = None


HUB_SECTION: Final = "hub"
NO_DOMAIN: Final = (
    "Set QUICK_LINKS_DOMAIN (or MCE_API_DOMAIN) to list each MCE's ArgoCD and console."
)
NO_HUB_DOMAIN: Final = (
    "Set QUICK_LINKS_HUB_DOMAIN (or QUICK_LINKS_DOMAIN, MCE_API_DOMAIN) to list the hub's "
    "ArgoCD and console, or give the hub its addresses in the links file's clusters map."
)


def _cluster_links(
    name: str, domain: str, templates: UrlTemplates, override: ClusterOverride | None
) -> tuple[CardLink, ...]:
    """The cluster's ArgoCD and console links, each from its override or its template."""
    links: list[CardLink] = []
    for label, template, given in (
        (ARGOCD_LABEL, templates.argocd, override.argocd if override else None),
        (CONSOLE_LABEL, templates.console, override.console if override else None),
    ):
        url = given or (
            render(template, cluster=name, domain=domain)
            if domain or not needs_domain(template)
            else None
        )
        if url is not None:
            links.append(CardLink(label, url))
    return tuple(links)


def _cluster_card(
    card_id: str,
    name: str,
    description: str | None,
    links: tuple[CardLink, ...],
) -> Card:
    has_argocd = any(link.label == ARGOCD_LABEL for link in links)
    return Card(
        id=card_id,
        name=name,
        description=description,
        icon=ARGOCD_ICON if has_argocd else "openshift",
        links=links,
    )


def _mce_description(mce: MceInfo) -> str | None:
    """``OpenShift 4.18.22 · 3 hosted clusters``, either half when it is known."""
    parts = [f"OpenShift {without_arch(mce.hub_version)}"] if mce.hub_version else []
    if (count := mce.cluster_count) is not None:
        parts.append(f"{count or 'no'} hosted cluster{'' if count == 1 else 's'}")
    return " · ".join(parts) or None


def generated_sections(
    config: GeneratedLinks,
    mces: Sequence[MceInfo],
    overrides: Mapping[str, ClusterOverride],
) -> tuple[list[Section], list[str]]:
    """The hub's section and one per site with MCEs, and what could not be generated."""
    sections: list[Section] = []
    problems: list[str] = []
    templates = config.templates
    if config.hub:
        links = _cluster_links(config.hub, config.hub_domain, templates, overrides.get(config.hub))
        if links:
            card = _cluster_card(f"hub:{config.hub}", config.hub, None, links)
            sections.append(
                Section(
                    HUB_SECTION,
                    "Hub",
                    "The cluster Wingman runs on",
                    DEFAULT_COLUMNS,
                    generated=True,
                    cards=(card,),
                )
            )
        else:
            problems.append(NO_HUB_DOMAIN)
    by_site: dict[str, list[MceInfo]] = {}
    for mce in mces:
        by_site.setdefault(mce.site, []).append(mce)
    missing_domain = False
    for site in sorted(by_site):
        cards: list[Card] = []
        for mce in sorted(by_site[site], key=lambda m: m.name):
            links = _cluster_links(mce.name, config.domain, templates, overrides.get(mce.name))
            if not links:
                missing_domain = True
                continue
            cards.append(
                _cluster_card(f"cluster:{mce.name}", mce.name, _mce_description(mce), links)
            )
        if cards:
            sections.append(
                Section(
                    f"site:{site}",
                    f"MCEs in {site}",
                    "Each MCE's ArgoCD and console",
                    DEFAULT_COLUMNS,
                    generated=True,
                    cards=tuple(cards),
                )
            )
    if missing_domain:
        problems.append(NO_DOMAIN)
    return sections, problems
