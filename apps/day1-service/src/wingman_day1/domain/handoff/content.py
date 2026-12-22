"""What one network exports, and what another holds of it: the same shapes both ways (ADR-0081).

A ``NetworkCopy`` is the sender's files the read pages need, and the answers
measured where the data is: each cluster's file with its drift, day2's
add-ons and its live status, each flavor's file with the older versions its clusters are on,
each policy's file with its status, and the supporting files (the specs'
template, each MCE's ``values.yaml``). The exporter builds one, the encoder
turns it into series, the decoder turns series back into one, and the
importer keeps the newest good one in memory.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Final

from wingman_core.domain.git import Commit
from wingman_day1.domain.handoff.codec import UnreadableError

type ClusterKey = tuple[str, str, str]
"""``(site, mce, name)``: a cluster's identity in its network, the stable one ADR-0081 promises."""

CLUSTER_FACTS: Final = (
    "kind",
    "env",
    "mastertag",
    "owner_merkaz",
    "owner_anaf",
    "owner_mador",
    "flavor",
    "flavor_version",
    "drift",
    "nodepools",
    "nodes",
    "status",
    "ocp_version",
    "nodes_ready",
)
"""The labels a cluster's series carries beside its identity, for Grafana and the counts.

The last three are its live status (``domain/status.py``'s ``LivePhase``, the version it runs,
its ready nodes), sent by an install that reads its MCEs."""


def commit_json(commit: Commit | None) -> dict[str, object] | None:
    """A commit as a document carries it."""
    if commit is None:
        return None
    return {
        "id": commit.id,
        "short_id": commit.short_id,
        "title": commit.title,
        "message": commit.message,
        "author_name": commit.author_name,
        "author_email": commit.author_email,
        "authored_at": commit.authored_at.isoformat(),
    }


def commit_of(value: object) -> Commit | None:
    """A document's commit back; ``UnreadableError`` when it is not one."""
    if value is None:
        return None
    if not isinstance(value, dict):
        raise UnreadableError("a last change that is not an object")
    try:
        return Commit(
            id=str(value["id"]),
            short_id=str(value["short_id"]),
            title=str(value["title"]),
            message=str(value["message"]),
            author_name=str(value["author_name"]),
            author_email=str(value["author_email"]),
            authored_at=dt.datetime.fromisoformat(str(value["authored_at"])),
            web_url="",
        )
    except (KeyError, ValueError) as exc:
        raise UnreadableError(f"a last change that is not one: {exc}") from exc


def _object(value: object, what: str) -> dict[str, object] | None:
    """``value`` when it is a JSON object or null; ``UnreadableError`` otherwise."""
    if value is None or isinstance(value, dict):
        return value
    raise UnreadableError(f"{what} is not an object")


def _text(value: object, what: str) -> str:
    if not isinstance(value, str):
        raise UnreadableError(f"{what} is not text")
    return value


@dataclass(frozen=True, slots=True)
class FileDoc:
    """One repository file: its path in the sender's repo, its text, its own last change."""

    path: str
    text: str
    last_change: Commit | None = None

    def to_json(self) -> dict[str, object]:
        """As a document carries it."""
        return {"path": self.path, "text": self.text, "last_change": commit_json(self.last_change)}

    @classmethod
    def of(cls, value: object) -> FileDoc:
        """A document's file back; ``UnreadableError`` when it is not one."""
        doc = _object(value, "a file")
        if doc is None:
            raise UnreadableError("no file")
        return cls(
            path=_text(doc.get("path"), "a file's path"),
            text=_text(doc.get("text"), "a file's text"),
            last_change=commit_of(doc.get("last_change")),
        )


@dataclass(frozen=True, slots=True)
class ClusterItem:
    """A cluster file, its facts, drift, add-ons and live status as its own network read them."""

    site: str
    mce: str
    name: str
    file: FileDoc
    facts: Mapping[str, str] = field(default_factory=dict)
    """``CLUSTER_FACTS`` that are not empty: what the cluster's series labels say."""
    drift: Mapping[str, object] | None = None
    """``GET /clusters/{name}/drift`` as an admin of the sender reads it."""
    addons: Mapping[str, object] | None = None
    """day2's ``GET /api/day2/clusters/{name}/addons``; ``None`` with ``addons_error``."""
    addons_error: str | None = None
    status: Mapping[str, object] | None = None
    """``GET /clusters/{name}/status`` as an admin of the sender reads it; ``None``: not sent."""
    reasons: tuple[tuple[str, str], ...] = ()
    """``(NodePool, problem)`` of what is wrong, for the ``cluster_problem`` series: sent, never
    read back (``status`` has them)."""

    @property
    def key(self) -> ClusterKey:
        """``(site, mce, name)``."""
        return (self.site, self.mce, self.name)

    def document(self) -> dict[str, object]:
        """What its packed document carries."""
        return {
            "file": self.file.to_json(),
            "drift": dict(self.drift) if self.drift is not None else None,
            "addons": dict(self.addons) if self.addons is not None else None,
            "addons_error": self.addons_error,
            "status": dict(self.status) if self.status is not None else None,
        }

    @classmethod
    def of(
        cls, key: ClusterKey, facts: Mapping[str, str], document: Mapping[str, object]
    ) -> ClusterItem:
        """From its series' labels and its unpacked document."""
        error = document.get("addons_error")
        return cls(
            site=key[0],
            mce=key[1],
            name=key[2],
            file=FileDoc.of(document.get("file")),
            facts=dict(facts),
            drift=_object(document.get("drift"), "a drift"),
            addons=_object(document.get("addons"), "an add-ons answer"),
            addons_error=error if isinstance(error, str) else None,
            status=_object(document.get("status"), "a live status"),
        )


@dataclass(frozen=True, slots=True)
class FlavorItem:
    """A flavor's file (its newest version), and the older versions its clusters are on."""

    name: str
    file: FileDoc
    versions: Mapping[str, str] = field(default_factory=dict)
    """An older version's file text, by version."""

    def document(self) -> dict[str, object]:
        """What its packed document carries."""
        return {"file": self.file.to_json(), "versions": dict(self.versions)}

    @classmethod
    def of(cls, name: str, document: Mapping[str, object]) -> FlavorItem:
        """From its unpacked document."""
        versions = _object(document.get("versions"), "a flavor's versions") or {}
        return cls(
            name=name,
            file=FileDoc.of(document.get("file")),
            versions={str(k): _text(v, "a version's text") for k, v in versions.items()},
        )


@dataclass(frozen=True, slots=True)
class PolicyItem:
    """A ``policies/`` file, freezes included, and its status as an admin of the sender reads it."""

    name: str
    file: FileDoc
    status: Mapping[str, object] | None = None

    def document(self) -> dict[str, object]:
        """What its packed document carries."""
        return {
            "file": self.file.to_json(),
            "status": dict(self.status) if self.status is not None else None,
        }

    @classmethod
    def of(cls, name: str, document: Mapping[str, object]) -> PolicyItem:
        """From its unpacked document."""
        return cls(
            name=name,
            file=FileDoc.of(document.get("file")),
            status=_object(document.get("status"), "a policy's status"),
        )


@dataclass(frozen=True, slots=True)
class FileItem:
    """A supporting file the read pages need, in the day1 or the specs repo."""

    repo: str
    file: FileDoc

    @property
    def key(self) -> tuple[str, str]:
        """``(repo, path)``."""
        return (self.repo, self.file.path)

    def document(self) -> dict[str, object]:
        """What its packed document carries."""
        return {"file": self.file.to_json()}

    @classmethod
    def of(cls, repo: str, document: Mapping[str, object]) -> FileItem:
        """From its unpacked document."""
        return cls(repo=repo, file=FileDoc.of(document.get("file")))


@dataclass(frozen=True, slots=True)
class NetworkCopy:
    """One network's export, as built or as held: the newest good one replaces the last."""

    generation: int
    """The export's id: Unix milliseconds by the sender's clock when it was built."""
    strip_prefix: str = ""
    """The sender's ``DAY1_CLUSTER_NAME_STRIP_PREFIX``: how its file stems name HostedClusters."""
    site_prefix: str = ""
    """The sender's ``NETWORK_SITE_PREFIX``: what its names put before the site."""
    clusters: tuple[ClusterItem, ...] = ()
    flavors: tuple[FlavorItem, ...] = ()
    policies: tuple[PolicyItem, ...] = ()
    files: tuple[FileItem, ...] = ()
    sites: tuple[tuple[str, str], ...] = ()
    """``(site, mce)``; ``mce`` empty for a site with no MCE."""

    @property
    def generated_at(self) -> dt.datetime:
        """When the sender built it."""
        return dt.datetime.fromtimestamp(self.generation / 1000, dt.UTC)
