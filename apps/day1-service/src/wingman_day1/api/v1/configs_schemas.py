"""The bodies of ``/api/day1/configs`` (ADR-0077): each config file and what uses it."""

from __future__ import annotations

from datetime import UTC
from typing import Literal

from pydantic import BaseModel, Field

from wingman_core.domain.git import Commit
from wingman_day1.application.approvals import RepoKey
from wingman_day1.application.config_sources import (
    ClusterUse,
    DefaultsUse,
    FlavorUse,
    MergeRequestUse,
    PolicyUse,
    Use,
)
from wingman_day1.application.configs import ConfigOverview, ConfigRow, Retirement


class ClusterUserOut(BaseModel):
    """A cluster whose file names the config, and the NodePools that do."""

    name: str
    site: str
    mce: str
    nodepools: list[str]
    """Empty when the file names it as a whole (its ``mcFiles``, or a file that does not parse)."""


class FlavorUserOut(BaseModel):
    """A flavor that names the config, and its versions that do."""

    name: str
    versions: list[str]
    """The latest, then the older versions clusters are still on; empty for one that does not
    parse."""


class MergeRequestOut(BaseModel):
    """An open merge request."""

    repo: Literal["day1", "specs"]
    iid: int
    title: str
    web_url: str

    @classmethod
    def of(cls, use: MergeRequestUse) -> MergeRequestOut:
        """From the use."""
        mr = use.merge_request
        repo: Literal["day1", "specs"] = "specs" if use.repo is RepoKey.SPECS else "day1"
        return cls(repo=repo, iid=mr.ref.iid, title=mr.title, web_url=mr.web_url)


class UsedByOut(BaseModel):
    """Everything that names a config: nothing in each list means it is unused."""

    clusters: list[ClusterUserOut] = Field(default_factory=list)
    flavors: list[FlavorUserOut] = Field(default_factory=list)
    merge_requests: list[MergeRequestOut] = Field(default_factory=list)
    """Open day1 and specs merge requests that add a line naming it."""
    policies: list[str] = Field(default_factory=list)
    """Replacement policies whose ``to`` it is."""
    defaults: bool = False
    """The nodepool defaults name it: never unused."""

    @classmethod
    def of(cls, users: tuple[Use, ...]) -> UsedByOut:
        """Grouped by kind, each user once, in the order found."""
        clusters: dict[tuple[str, str, str], list[str]] = {}
        flavors: dict[str, list[str]] = {}
        merge_requests: dict[tuple[RepoKey, int], MergeRequestOut] = {}
        out = cls()
        for use in users:
            match use:
                case ClusterUse(ref=ref, nodepool=nodepool):
                    pools = clusters.setdefault((ref.name, ref.site, ref.mce), [])
                    if nodepool and nodepool not in pools:
                        pools.append(nodepool)
                case FlavorUse(name=name, version=version):
                    versions = flavors.setdefault(name, [])
                    if version and version not in versions:
                        versions.append(version)
                case MergeRequestUse(repo=repo, merge_request=mr):
                    merge_requests.setdefault((repo, mr.ref.iid), MergeRequestOut.of(use))
                case PolicyUse(name=name):
                    out.policies.append(name)
                case DefaultsUse():
                    out.defaults = True
        out.clusters = [
            ClusterUserOut(name=n, site=s, mce=m, nodepools=p) for (n, s, m), p in clusters.items()
        ]
        out.flavors = [FlavorUserOut(name=n, versions=v) for n, v in flavors.items()]
        out.merge_requests = list(merge_requests.values())
        return out


class LastChangeOut(BaseModel):
    """The commit that last changed a file (ADR-0035): who, when, why."""

    short_id: str
    title: str
    author: str
    at: str
    """ISO 8601, UTC."""
    web_url: str

    @classmethod
    def of(cls, commit: Commit) -> LastChangeOut:
        """From the commit."""
        return cls(
            short_id=commit.short_id,
            title=commit.title,
            author=commit.author_name,
            at=commit.authored_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
            web_url=commit.web_url,
        )


class ConfigOut(BaseModel):
    """``GET /api/day1/configs``: one config file."""

    kind: Literal["machine-config", "network-template", "tuning-profile", "tuning-variant"]
    name: str
    """The config's name; a network template's hardware type; a profile's name."""
    cluster: str | None
    """A tuning variant's cluster (its folder under ``tuning/``)."""
    path: str
    state: Literal["used", "unused", "orphaned"]
    """``orphaned``: a tuning variant whose cluster has no file, and that nothing names."""
    used_by: UsedByOut
    replaced_by: list[str]
    """Replacement policies whose ``from`` it is (ADR-0076)."""
    deleting: MergeRequestOut | None
    """An open merge request that deletes it: Delete is not offered again."""
    last_change: LastChangeOut | None

    @classmethod
    def of(cls, row: ConfigRow) -> ConfigOut:
        """From the row."""
        config = row.file.id
        return cls(
            kind=config.kind.value,
            name=config.name,
            cluster=config.cluster,
            path=str(row.file.path),
            state=row.state.value,
            used_by=UsedByOut.of(row.users),
            replaced_by=list(row.replaced_by),
            deleting=MergeRequestOut.of(row.deleting) if row.deleting else None,
            last_change=LastChangeOut.of(row.last_change) if row.last_change else None,
        )


class ConfigsOut(BaseModel):
    """``GET /api/day1/configs``: every config, and the commit they were read at."""

    configs: list[ConfigOut]
    last_commit_id: str | None
    """Send it back with a delete: it guards the file (ADR-0006, ADR-0035)."""

    @classmethod
    def of(cls, overview: ConfigOverview) -> ConfigsOut:
        """From the overview."""
        return cls(
            configs=[ConfigOut.of(r) for r in overview.rows],
            last_commit_id=overview.last_commit_id,
        )


class RetirementOut(BaseModel):
    """A replacement policy that is done: the files Retire deletes with it (ADR-0077)."""

    done: bool
    """Nothing names its ``from`` any more."""
    files: list[str]
    """The ``from`` files still in the repo; the policy's own file goes with them."""

    @classmethod
    def of(cls, retirement: Retirement | None) -> RetirementOut | None:
        """From the retirement; ``None`` for a limit or a file that does not parse."""
        if retirement is None:
            return None
        return cls(done=retirement.done, files=[str(p) for p in retirement.files])
