"""The bodies of ``/api/day1/seeds/{seed}``: a new KV cluster's draft and its create (ADR-0069)."""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field

from wingman_day1.api.v1.schemas import _In
from wingman_day1.application.kv_clusters import KvChoices, KvDraft, SeenFlavor
from wingman_day1.application.kv_flavor import KvFlavor
from wingman_day1.domain.kv_clusters import MAX_KV_WORKERS
from wingman_day1.domain.kv_create import DEFAULT_KV_WORKERS, STANDBY_WORKERS, KvModel
from wingman_day1.domain.kv_flavor import (
    KvSources,
    addon_names,
    declared_parts,
    flavor_node_type,
    flavor_owner,
    locked_paths,
)

Workers = Annotated[int, Field(ge=1, le=MAX_KV_WORKERS)]
Owner = Annotated[str, Field(min_length=1, max_length=10, pattern=r"^[0-9]+$")]


class KvModelOut(BaseModel):
    """The KV cluster a new one copies its owner, configs and tuning profiles from."""

    name: str
    site: str
    seed: str
    configs: list[str]
    tuning_config: str | list[str] | None
    """Its first NodePool's ``tuningConfig``: one profile, several, or none."""
    flavor: str | None
    """The flavor its header names (an imported KV cluster's is the KV flavor); ``None``: none."""
    flavor_version: str | None

    @classmethod
    def of(cls, model: KvModel) -> KvModelOut:
        """From a model."""
        tuning = model.tuning_config
        if isinstance(tuning, list):
            tuning = [str(name) for name in tuning]
        return cls(
            name=model.ref.name,
            site=model.ref.site,
            seed=model.ref.mce,
            configs=list(model.configs),
            tuning_config=tuning if isinstance(tuning, str | list) else None,
            flavor=model.flavor,
            flavor_version=model.flavor_version,
        )


Source = Literal["flavor", "model", "request", "seed", "none"]


class KvFlavorOut(BaseModel):
    """The KV clusters' flavor a new one follows (ADR-0069's 2026-12-19 amendment)."""

    name: str
    version: str
    """Its newest version: the file's ``specVersion``."""
    node_type: str | None
    """Its node type: the pre-fill of the zone's bare-metal pool."""
    gives: list[str]
    """What it declares, in words (configs, node labels, tuning, ..., add-ons)."""
    addons: list[str]
    """Its add-ons, ``team/name version``: requested in the header, installed after the merge."""
    locked: list[str]
    """Its locked paths: none can be changed in the dialog."""
    owner: dict[str, str]
    """The owner numbers it sets: never asked, never replaced."""

    @classmethod
    def of(cls, flavor: KvFlavor) -> KvFlavorOut | None:
        """The flavor when it builds the draft; ``None`` otherwise."""
        spec = flavor.used
        if spec is None:
            return None
        return cls(
            name=spec.metadata.name,
            version=spec.metadata.version,
            node_type=flavor_node_type(spec),
            gives=declared_parts(spec),
            addons=addon_names(spec),
            locked=locked_paths(spec),
            owner=flavor_owner(spec),
        )


class KvSourcesOut(BaseModel):
    """Where the parts of the file the dialog does not choose come from."""

    owner: Source
    """``flavor`` (every number), ``model`` or ``request`` (asked: nothing gives it)."""
    configs: Source
    tuning: Source
    infra_env: Source
    """``flavor``: its node type's pool in the zone; ``seed``: the seed's, or the one chosen."""

    @classmethod
    def of(cls, sources: KvSources) -> KvSourcesOut:
        """From the draft's sources."""
        return cls.model_validate(
            {
                "owner": sources.owner,
                "configs": sources.configs,
                "tuning": sources.tuning,
                "infra_env": sources.infra_env,
            }
        )


class KvDraftOut(BaseModel):
    """``GET /seeds/{seed}/kv-cluster-draft``: the new KV cluster's file as Wingman fills it."""

    seed: str
    site: str
    name: str | None
    """``ocp4-<lc>-kv-<site>-<zone>-<id>``, the lowest free id; ``None`` with ``problems``."""
    zone: str | None
    zones: list[str]
    """The seed name's zone, or the zones of its bare-metal InfraEnvs when it gives none."""
    mastertag: str | None
    versions: list[str]
    """The releases the seed offers, newest first, its default spelled as its values.yaml."""
    infra_env: str | None
    infra_envs: list[str]
    """The zone's bare-metal InfraEnvs (``<flavor>-mtl-<zone>``) to choose from."""
    infra_envs_from: Literal["hub", "files"]
    """``hub``: read live; ``files``: what the seed's KV clusters name (live status off)."""
    workers: int
    default_workers: int
    max_workers: int
    standby_workers: list[int]
    """The capacity policy's ``standbyWorkers`` range, ``[1, 5]``: a standby KV cluster's size."""
    model: KvModelOut | None
    """``None`` when no KV cluster exists: the owner is then the request's, no configs."""
    kv_flavor: str
    """``DAY1_KV_FLAVOR``: the name of the flavor a new KV cluster follows."""
    flavor_status: Literal["used", "missing", "unreadable"]
    """``missing``: no flavor of that name, the model alone (ADR-0069 §1); ``unreadable``: a
    problem, never a fallback."""
    flavor: KvFlavorOut | None
    """The flavor, while ``flavor_status`` is ``used``."""
    sources: KvSourcesOut
    owner: dict[str, str]
    path: str | None
    yaml: str | None
    """The file provision-cluster gets; ``None`` while ``problems`` say why not."""
    problems: list[str]

    @classmethod
    def of(cls, draft: KvDraft) -> KvDraftOut:
        """From a draft."""
        ref = draft.ref
        return cls(
            seed=draft.seed,
            site=draft.site,
            name=draft.name,
            zone=draft.zone,
            zones=list(draft.zones),
            mastertag=draft.mastertag,
            versions=list(draft.versions),
            infra_env=draft.infra_env,
            infra_envs=list(draft.infra_envs),
            infra_envs_from="hub" if draft.infra_envs_from == "hub" else "files",
            workers=draft.workers,
            default_workers=DEFAULT_KV_WORKERS,
            max_workers=MAX_KV_WORKERS,
            standby_workers=list(STANDBY_WORKERS),
            model=KvModelOut.of(draft.model) if draft.model else None,
            kv_flavor=draft.flavor.name,
            flavor_status=draft.flavor.status.value,
            flavor=KvFlavorOut.of(draft.flavor),
            sources=KvSourcesOut.of(draft.sources),
            owner=dict(draft.owner),
            path=str(ref.path) if ref else None,
            yaml=draft.content,
            problems=list(draft.problems),
        )


class KvOwnerIn(_In):
    """The owner numbers, when no KV cluster exists to copy them from (ADR-0028)."""

    merkaz: Owner
    anaf: Owner
    mador: Owner


class CreateKvClusterIn(_In):
    """``POST /seeds/{seed}/kv-clusters``: the draft's choices, and the name it showed."""

    name: str = Field(min_length=1, max_length=63)
    """The name the draft showed; another free name now is a 409, never a silent other one."""
    zone: str | None = Field(default=None, min_length=1, max_length=63)
    infra_env: str | None = Field(default=None, min_length=1, max_length=253)
    mastertag: str | None = Field(default=None, min_length=1, max_length=64)
    workers: Workers = DEFAULT_KV_WORKERS
    owner: KvOwnerIn | None = None
    """Read only when no KV cluster exists to copy the owner from."""
    flavor_version: str | None = Field(default=None, min_length=1, max_length=64)
    """The KV flavor's version the draft showed, ``null`` for none: when sent, another now is a
    409, so a person never sends a file they did not see."""

    def seen(self) -> SeenFlavor | None:
        """The flavor the draft showed, when the body says."""
        return (
            SeenFlavor(self.flavor_version) if "flavor_version" in self.model_fields_set else None
        )

    def choices(self) -> KvChoices:
        """As the use case takes them."""
        owner = self.owner.model_dump() if self.owner else {}
        return KvChoices(self.zone, self.infra_env, self.mastertag, self.workers, owner)
