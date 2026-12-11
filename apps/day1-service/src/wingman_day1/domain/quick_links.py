"""Quick Links: the launcher's sections and cards, the links file and the page (ADR-0052).

Wingman generates a card for the hub it runs on and one for every MCE of the
day1 repo (:mod:`wingman_day1.domain.quick_links_generated`); a cluster whose
addresses differ gets its own in the links file's ``clusters`` map. The
team's other links are the links file's ``sections``
(:func:`parse_links_file`), in the style of the team's homepage dashboard.

Pure: the file's text comes in, the cards go out. A bad link or section is
skipped and reported, never fatal: a launcher with one typo still launches.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Final
from urllib.parse import urlsplit

import yaml

MAX_SECTIONS: Final = 50
MAX_LINKS: Final = 100
MAX_NAME: Final = 80
MAX_DESCRIPTION: Final = 200
MAX_URL: Final = 2048
MIN_COLUMNS: Final = 1
MAX_COLUMNS: Final = 6
DEFAULT_COLUMNS: Final = 4
DEFAULT_ICON: Final = "link"

_ICON_KEY: Final = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
_SLUG_JUNK: Final = re.compile(r"[^a-z0-9]+")

_SECTION_KEYS: Final = frozenset({"name", "description", "columns", "links"})
_LINK_KEYS: Final = frozenset({"name", "url", "description", "icon"})
_FILE_KEYS: Final = frozenset({"sections", "clusters"})
_CLUSTER_KEYS: Final = frozenset({"argocd", "console"})


# ── The cards ─────────────────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class CardLink:
    """One link of a card: a generated card's are labelled, a file card's one is not."""

    label: str | None
    url: str


@dataclass(frozen=True, slots=True)
class Card:
    """One card: ``links[0]`` is its own link (the title opens it)."""

    id: str
    name: str
    description: str | None
    icon: str
    links: tuple[CardLink, ...]


@dataclass(frozen=True, slots=True)
class Section:
    """A heading and its cards."""

    id: str
    name: str
    description: str | None
    columns: int
    generated: bool
    cards: tuple[Card, ...]


def slug(text: str) -> str:
    """``Core GitOps`` → ``core-gitops``; the stable part of an id."""
    return _SLUG_JUNK.sub("-", text.lower()).strip("-")


# ── The links file ────────────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class ClusterOverride:
    """A cluster's own addresses, for one that does not follow the templates."""

    argocd: str | None = None
    console: str | None = None


class LinksFileState(StrEnum):
    """Whether the links file was read."""

    LOADED = "loaded"
    """Read; parts of it may still have been skipped (its ``problems`` say which)."""
    MISSING = "missing"
    """No file at the path: no team links, which is not an error."""
    INVALID = "invalid"
    """Unreadable, not YAML, or not a mapping: no team links."""


class LinksFileUnreadableError(Exception):
    """The links file exists but cannot be read (its message says why)."""


@dataclass(frozen=True, slots=True)
class LinksFile:
    """The links file, parsed: its sections, its cluster addresses, and its problems."""

    state: LinksFileState
    sections: tuple[Section, ...] = ()
    clusters: Mapping[str, ClusterOverride] = field(default_factory=dict)
    problems: tuple[str, ...] = ()


MISSING_LINKS_FILE: Final = LinksFile(LinksFileState.MISSING)


def unreadable_links_file(reason: str) -> LinksFile:
    """A links file that exists but could not be read."""
    return LinksFile(LinksFileState.INVALID, problems=(f"the links file cannot be read: {reason}",))


def is_http_url(value: str) -> bool:
    """An absolute ``http(s)://`` URL with a host, of at most :data:`MAX_URL` characters."""
    if len(value) > MAX_URL or any(c.isspace() for c in value):
        return False
    parts = urlsplit(value)
    return parts.scheme in ("http", "https") and bool(parts.hostname)


def _text(value: object, *, limit: int) -> str | None:
    """A non-empty string of at most ``limit`` characters, stripped; ``None`` otherwise."""
    if isinstance(value, str) and value.strip() and len(value.strip()) <= limit:
        return value.strip()
    return None


class _Problems:
    def __init__(self) -> None:
        self.lines: list[str] = []

    def add(self, where: str, message: str) -> None:
        self.lines.append(f"{where}: {message}" if where else message)

    def unknown_keys(self, where: str, raw: Mapping[object, object], known: frozenset[str]) -> None:
        unknown = sorted(str(k) for k in raw if k not in known)
        if unknown:
            self.add(where, "unknown key " + ", ".join(repr(k) for k in unknown) + " (ignored)")


def parse_links_file(text: str) -> LinksFile:
    """The links file's sections and cluster addresses; every problem is listed, none is fatal.

    Not YAML, or not a mapping: ``INVALID`` and nothing. A link without a
    name or an http(s) URL is skipped, a section without a name or links
    too; the rest is kept.
    """
    try:
        raw = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        mark = getattr(exc, "problem_mark", None)
        where = f" (line {mark.line + 1})" if mark is not None else ""
        return LinksFile(LinksFileState.INVALID, problems=(f"the links file is not YAML{where}",))
    if raw is None:
        return LinksFile(LinksFileState.LOADED)
    if not isinstance(raw, dict):
        return LinksFile(
            LinksFileState.INVALID,
            problems=("the links file must be a mapping with 'sections' and 'clusters'",),
        )
    problems = _Problems()
    problems.unknown_keys("", raw, _FILE_KEYS)
    sections = _sections(raw.get("sections"), problems)
    clusters = _clusters(raw.get("clusters"), problems)
    return LinksFile(LinksFileState.LOADED, tuple(sections), clusters, tuple(problems.lines))


def _sections(raw: object, problems: _Problems) -> list[Section]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        problems.add("sections", "must be a list")
        return []
    if len(raw) > MAX_SECTIONS:
        problems.add("sections", f"at most {MAX_SECTIONS}; the rest are left out")
    sections: list[Section] = []
    ids: set[str] = set()
    for index, item in enumerate(raw[:MAX_SECTIONS]):
        section = _section(index, item, problems)
        if section is None:
            continue
        if section.id in ids:
            problems.add(f'sections[{index}] "{section.name}"', "a section of that name is above")
            continue
        ids.add(section.id)
        sections.append(section)
    return sections


def _section(index: int, raw: object, problems: _Problems) -> Section | None:
    where = f"sections[{index}]"
    if not isinstance(raw, dict):
        problems.add(where, "must be a mapping with a name and links (skipped)")
        return None
    name = _text(raw.get("name"), limit=MAX_NAME)
    if name is None:
        problems.add(where, f"needs a name of 1 to {MAX_NAME} characters (skipped)")
        return None
    where = f'{where} "{name}"'
    problems.unknown_keys(where, raw, _SECTION_KEYS)
    description = _description(raw.get("description"), where, problems)
    columns = raw.get("columns", DEFAULT_COLUMNS)
    if (
        isinstance(columns, bool)
        or not isinstance(columns, int)
        or not (MIN_COLUMNS <= columns <= MAX_COLUMNS)
    ):
        problems.add(
            where, f"columns must be {MIN_COLUMNS} to {MAX_COLUMNS} (using {DEFAULT_COLUMNS})"
        )
        columns = DEFAULT_COLUMNS
    section_slug = slug(name) or f"section-{index}"
    cards = _cards(raw.get("links"), where, section_slug, problems)
    if not cards:
        problems.add(where, "has no links (skipped)")
        return None
    return Section(
        f"file:{section_slug}", name, description, columns, generated=False, cards=tuple(cards)
    )


def _description(raw: object, where: str, problems: _Problems) -> str | None:
    if raw is None:
        return None
    description = _text(raw, limit=MAX_DESCRIPTION)
    if description is None:
        problems.add(where, f"description must be text of at most {MAX_DESCRIPTION} characters")
    return description


def _cards(raw: object, where: str, section_slug: str, problems: _Problems) -> list[Card]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        problems.add(where, "links must be a list")
        return []
    if len(raw) > MAX_LINKS:
        problems.add(where, f"at most {MAX_LINKS} links; the rest are left out")
    cards: list[Card] = []
    ids: set[str] = set()
    for index, item in enumerate(raw[:MAX_LINKS]):
        card = _card(f"{where} links[{index}]", item, section_slug, index, problems)
        if card is None:
            continue
        if card.id in ids:
            problems.add(f'{where} links[{index}] "{card.name}"', "a link of that name is above")
            continue
        ids.add(card.id)
        cards.append(card)
    return cards


def _card(
    where: str, raw: object, section_slug: str, index: int, problems: _Problems
) -> Card | None:
    if not isinstance(raw, dict):
        problems.add(where, "must be a mapping with a name and a url (skipped)")
        return None
    name = _text(raw.get("name"), limit=MAX_NAME)
    if name is None:
        problems.add(where, f"needs a name of 1 to {MAX_NAME} characters (skipped)")
        return None
    where = f'{where} "{name}"'
    problems.unknown_keys(where, raw, _LINK_KEYS)
    url = raw.get("url")
    if not isinstance(url, str) or not is_http_url(url.strip()):
        problems.add(where, "url must be an http(s) URL with a host (skipped)")
        return None
    url = url.strip()
    icon = raw.get("icon", DEFAULT_ICON)
    if not isinstance(icon, str) or not _ICON_KEY.match(icon):
        problems.add(where, f"icon must be a key such as 'gitlab' (using {DEFAULT_ICON!r})")
        icon = DEFAULT_ICON
    return Card(
        id=f"file:{section_slug}:{slug(name) or f'link-{index}'}",
        name=name,
        description=_description(raw.get("description"), where, problems),
        icon=icon,
        links=(CardLink(None, url),),
    )


def _clusters(raw: object, problems: _Problems) -> dict[str, ClusterOverride]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        problems.add("clusters", "must be a mapping of cluster name to its addresses")
        return {}
    clusters: dict[str, ClusterOverride] = {}
    for name, addresses in raw.items():
        where = f"clusters.{name}"
        if not isinstance(name, str) or not name.strip():
            problems.add("clusters", "every key must be a cluster name")
            continue
        if not isinstance(addresses, dict):
            problems.add(where, "must be a mapping with argocd and console URLs")
            continue
        problems.unknown_keys(where, addresses, _CLUSTER_KEYS)
        urls: dict[str, str | None] = {}
        for key in sorted(_CLUSTER_KEYS):
            value = addresses.get(key)
            if value is None:
                urls[key] = None
            elif isinstance(value, str) and is_http_url(value.strip()):
                urls[key] = value.strip()
            else:
                problems.add(where, f"{key} must be an http(s) URL with a host (using the pattern)")
                urls[key] = None
        clusters[name.strip()] = ClusterOverride(argocd=urls["argocd"], console=urls["console"])
    return clusters


# ── The page ──────────────────────────────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class Board:
    """Everything the page shows."""

    sections: tuple[Section, ...]
    problems: tuple[str, ...]
    links_file: LinksFile
    links_path: str
