"""A new KV cluster from the KV clusters' flavor (ADR-0069's 2026-12-19 amendment, ADR-0075).

The user (2026-12-19): "About the create KV cluster: it uses a flavor, and
the button of the create kv-cluster doesn't pull from the flavor kv." The
platform keeps a flavor for its KV clusters, found by its name
(``DAY1_KV_FLAVOR``, ``kv``), and the KV clusters already there were imported
into it. A new one is built from the flavor's newest version as a tenant's
create from a flavor is, since a flavor owns what it declares (ADR-0075):

- **The flavor** gives its one nodepool's configuration (configs, node
  labels, tuning profiles, scale-down policy, name), its image mirrors and any
  owner number it sets, its add-ons (the header's ``wingmanAddons``, installed
  after the merge as a tenant's are), and its node type as the pre-fill of
  the zone's bare-metal pool (:func:`node_type_pool`).
- **The seed** gives the name, the zone, the version and the pools.
- **The model** (the newest KV cluster, ``kv_create.choose_model``) gives
  only what the flavor does not declare: the owner, and the configs or tuning
  profiles of a flavor that sets none (:func:`kv_flavor_inputs`). A model
  imported into the flavor agrees with it, and the flavor still decides.

A KV cluster has one NodePool (ADR-0069), so a flavor that declares more
than one nodepool makes none (:func:`shape_problems`). Pure.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final, cast

from wingman_day1.domain.flavor_nodepools import shown
from wingman_day1.domain.image_mirrors import DROP_MCE_MIRRORS, IMAGE_MIRRORS
from wingman_day1.domain.kv_create import OWNER_FIELDS, KvModel, KvPool, model_configs, pool_zone
from wingman_day1.domain.node_types import infra_env_name
from wingman_day1.domain.nodepool_names import SUFFIX_INPUT
from wingman_day1.domain.scale_down_policy import INPUT as POLICY_INPUT
from wingman_day1.domain.specs import ClusterSpec
from wingman_day1.domain.tuning_profiles import TUNING_INPUT
from wingman_day1.domain.zone_inputs import NODE_TYPE_INPUT, ZONES_INPUT

DEFAULT_KV_FLAVOR: Final = "kv"
"""``DAY1_KV_FLAVOR``'s default: the name of production's flavor for its KV clusters."""
ADR: Final = "ADR-0069's 2026-12-19 amendment"
CONFIGS: Final = "configs"
LABELS: Final = "node_labels"
_SEED_KEYS: Final = frozenset({NODE_TYPE_INPUT, ZONES_INPUT, "infra_env", "replicas"})
"""What the seed and the dialog give a KV cluster's NodePool: never the flavor's preset."""
_PARTS: Final = (
    (CONFIGS, "configs"),
    (LABELS, "node labels"),
    (TUNING_INPUT, "tuning"),
    (POLICY_INPUT, "scale-down policy"),
    (SUFFIX_INPUT, "NodePool name"),
    (NODE_TYPE_INPUT, "node type"),
)


@dataclass(frozen=True, slots=True)
class KvSources:
    """Where a new KV cluster's owner, configs, tuning and pool come from."""

    owner: str = "request"
    """``flavor`` (every number), ``model``, or ``request`` (asked: nothing else gives it)."""
    configs: str = "none"
    """``flavor``, ``model``, or ``none``."""
    tuning: str = "none"
    """``flavor``, ``model``, or ``none``."""
    infra_env: str = "seed"
    """``flavor`` (its node type's pool in the zone) or ``seed`` (the seed's, or a choice)."""


def flavor_nodepool(spec: ClusterSpec) -> Mapping[str, object]:
    """The flavor's first nodepool as it presets it; empty when it declares none."""
    pools = spec.presets().get("nodepools")
    if isinstance(pools, list) and pools and isinstance(pools[0], Mapping):
        return cast("Mapping[str, object]", pools[0])
    return {}


def shape_problems(spec: ClusterSpec) -> list[str]:
    """A KV cluster has one NodePool: a flavor that declares more cannot make one."""
    count = spec.nodepool_count()
    if count <= 1:
        return []
    return [
        f"flavor {spec.metadata.name} declares {count} nodepools "
        f"({shown(spec.nodepool_names())}); a KV cluster has one NodePool ({ADR})"
    ]


def flavor_node_type(spec: ClusterSpec) -> str | None:
    """The node type the flavor presets for its nodepool (ADR-0075 point 3), if any."""
    node_type = flavor_nodepool(spec).get(NODE_TYPE_INPUT)
    return node_type if isinstance(node_type, str) and node_type else None


def node_type_pool(node_type: str | None, zone: str | None) -> str | None:
    """``<node type>-<zone>`` when it is a bare-metal pool of ``zone``: the flavor's pre-fill."""
    if not node_type or not zone:
        return None
    name = infra_env_name(node_type, zone)
    return name if pool_zone(name) == zone else None


def _declared(spec: ClusterSpec, key: str) -> bool:
    """Whether the flavor sets its nodepool's ``key``, as a preset or a lock it enforces."""
    paths = {f"nodepools[0].{key}", f"nodepools[*].{key}"}
    return key in flavor_nodepool(spec) or bool(paths & set(locked_paths(spec)))


def flavor_owner(spec: ClusterSpec) -> dict[str, str]:
    """The owner numbers the flavor sets (``owner_merkaz``, ...), as text."""
    presets = spec.presets()
    found: dict[str, str] = {}
    for key in OWNER_FIELDS:
        value = presets.get(f"owner_{key}")
        if isinstance(value, str | int) and not isinstance(value, bool) and str(value):
            found[key] = str(value)
    return found


def kv_owner(
    spec: ClusterSpec | None, model: KvModel | None, asked: Mapping[str, str]
) -> tuple[dict[str, str], str]:
    """The new KV cluster's owner and where it comes from: the flavor's, then the model's.

    The request's numbers count only when no KV cluster exists to copy; the
    flavor's are never replaced (a number it locks cannot be changed).
    """
    own = flavor_owner(spec) if spec is not None else {}
    rest = model.owner if model is not None else asked
    owner = {**{k: v for k, v in rest.items() if k in OWNER_FIELDS and v}, **own}
    if own and all(key in own for key in OWNER_FIELDS):
        return owner, "flavor"
    return owner, "model" if model is not None else "request"


def declared_parts(spec: ClusterSpec) -> list[str]:
    """What the flavor declares for a KV cluster, in words, for the dialog's hint."""
    parts = ["owner"] if flavor_owner(spec) else []
    parts += [word for key, word in _PARTS if _declared(spec, key)]
    if any(key in spec.presets() for key in (IMAGE_MIRRORS, DROP_MCE_MIRRORS)):
        parts.append("image mirrors")
    if spec.spec.day2.addons:
        parts.append("add-ons")
    return parts


def _model_part(model: KvModel | None, key: str, model_cluster: str) -> object:
    """The model's configs (its network config re-expanded) or tuning profiles; ``None`` if none."""
    if model is None:
        return None
    if key == CONFIGS:
        return model_configs(model, model_cluster) or None
    return model.tuning_config if model.tuning_config not in (None, "", []) else None


def _part_source(spec: ClusterSpec | None, model: KvModel | None, key: str) -> str:
    if spec is not None and _declared(spec, key):
        return "flavor"
    return "none" if _model_part(model, key, "") is None else "model"


def kv_sources(
    spec: ClusterSpec | None,
    model: KvModel | None,
    *,
    owner: str,
    infra_env: str | None,
    prefill: str | None,
) -> KvSources:
    """Where the draft's parts come from: what the flavor declares, else the model's.

    Without the flavor (``spec`` ``None``) the model gives the configs and
    tuning profiles it has (ADR-0069 §1). ``prefill`` is the flavor's node
    type's pool in the zone (:func:`node_type_pool`).
    """
    return KvSources(
        owner=owner,
        configs=_part_source(spec, model, CONFIGS),
        tuning=_part_source(spec, model, TUNING_INPUT),
        infra_env="flavor" if infra_env is not None and infra_env == prefill else "seed",
    )


def kv_flavor_inputs(
    spec: ClusterSpec,
    pool: KvPool,
    *,
    owner: Mapping[str, str],
    model: KvModel | None,
    model_cluster: str,
) -> dict[str, object]:
    """The create's variables from the flavor: its nodepool's configuration on the seed's pool.

    They are rendered over the flavor's presets, with its locks applied after,
    as a tenant's create is. The model gives the configs or tuning profiles
    only when the flavor declares none; ``model_cluster`` is its clusterName.
    The zone label is Wingman's, added at the render (``zone_labels``); the
    replicas are the dialog's (a flavor sets none, ADR-0040's 2026-12-03
    amendment).
    """
    nodepool = {k: v for k, v in flavor_nodepool(spec).items() if k not in _SEED_KEYS}
    nodepool.update(infra_env=pool.infra_env, replicas=pool.workers)
    for key in (CONFIGS, TUNING_INPUT):
        copied = None if _declared(spec, key) else _model_part(model, key, model_cluster)
        if copied is not None:
            nodepool[key] = copied
    owners = {f"owner_{key}": value for key, value in owner.items()}
    return {**owners, "nodepools": [nodepool]}


def addon_names(spec: ClusterSpec) -> list[str]:
    """The flavor's add-ons as ``team/name version``."""
    return [f"{a.key} {a.version}" for a in spec.spec.day2.addons]


def locked_paths(spec: ClusterSpec) -> list[str]:
    """The flavor's locked paths a create enforces."""
    return [str(lock.path) for lock in spec.locks()]
