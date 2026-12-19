"""A new KV cluster's draft from the KV clusters' flavor (ADR-0069's 2026-12-19 amendment).

The fixtures' ``kv`` flavor (``DAY1_KV_FLAVOR``'s default) declares one
nodepool, ``hypervisors``, node type ``c200-mtl``, the KV configs locked, and
the add-on ``redbull/cluster-roles``; the seed ``ocp4-prod-seed-site1-az1-a``
holds ``-a`` and ``-b`` (no header, configs chrony and kubevirt tuning, pool
``r760-mtl-az1``), and its hub is not read.
"""

from __future__ import annotations

from typing import Any

from wingman_core.infrastructure.fake_gitlab import InMemoryGitLab
from wingman_day1.api.deps import Day1Context
from wingman_day1.application.kv_flavor import FlavorStatus
from wingman_day1.domain.addons import RequestedAddon
from wingman_day1.domain.cluster_file import load_values, read_values
from wingman_day1.domain.cluster_header import read_provenance
from wingman_day1.domain.kv_flavor import KvSources

SEED = "ocp4-prod-seed-site1-az1-a"
B = f"sites/site1/mces/{SEED}/hostedClusters/ocp4-prod-kv-site1-az1-b.yaml"
KV_CONFIGS = ("nm-conf", "workers-chrony-configuration", "kubevirt-worker-tuning")


def configs_of(content: str) -> tuple[str, ...]:
    """The one NodePool's configs, as written."""
    (pool,) = read_values(load_values(content)).nodepools
    return pool.configs


async def test_the_flavor_gives_what_it_declares_and_the_file_follows_it(
    context: Day1Context,
) -> None:
    draft = await context.kv_clusters.draft(SEED)
    assert draft.problems == ()
    assert (draft.flavor.status, draft.flavor.name) == (FlavorStatus.USED, "kv")
    assert draft.sources == KvSources(
        owner="model", configs="flavor", tuning="none", infra_env="flavor"
    )
    # The flavor's node type pre-fills the zone's pool; the seed's own stays a choice
    assert (draft.infra_env, draft.infra_envs) == ("c200-mtl-az1", ("c200-mtl-az1", "r760-mtl-az1"))
    content = draft.content or ""
    header = read_provenance(content)
    assert (header.spec_name, header.spec_version) == ("kv", "1.0.0")
    assert header.requested_addons == (RequestedAddon("redbull", "cluster-roles", "main", {}),)
    assert configs_of(content) == KV_CONFIGS  # the flavor's, not the model's
    (pool,) = read_values(load_values(content)).nodepools
    assert pool.infra_env_name == "c200-mtl-az1"
    assert load_values(content)["owner"] == {"merkaz": "1000", "anaf": "10", "mador": "1"}


async def test_an_imported_model_still_gives_only_what_the_flavor_does_not_declare(
    context: Day1Context, support: Any, gitlab: InMemoryGitLab
) -> None:
    imported = (
        '# specName: "kv"\n# specVersion: "1.0.0"\n'
        'owner:\n  merkaz: "1000"\n  anaf: "10"\n  mador: "1"\n\nmastertag: 4.17.58-x86_64\n\n'
        "nodepool:\n- infraEnvName: r760-mtl-az1\n  replicas: 3\n  configs:\n"
        "  - name: worker-kubeletconfig-reserved\n"
        "  tuningConfig: tuned-sysctl-baseline\n"
        "  nodeLabels:\n    topology.kubernetes.io/zone: az1\n"
    )
    await support.push(gitlab, support.DAY1, branch="main", file=B, content=imported)
    draft = await context.kv_clusters.draft(SEED)
    assert draft.model is not None
    assert (draft.model.ref.name, draft.model.flavor) == ("ocp4-prod-kv-site1-az1-b", "kv")
    content = draft.content or ""
    assert configs_of(content) == KV_CONFIGS  # its configs are the flavor's to give
    # It declares no tuning profiles: the model's own, as it is the customer's
    (pool,) = read_values(load_values(content)).nodepools
    assert pool.tuning_config == "tuned-sysctl-baseline"
    assert draft.sources.tuning == "model"


async def test_with_no_flavor_of_that_name_the_model_alone_and_no_header(
    support: Any, gitlab: InMemoryGitLab, clock: Any
) -> None:
    app = support.build_app(
        gitlab=gitlab, hub=None, identity=None, day2=None, clock=clock, day1_kv_flavor="none-such"
    )
    draft = await app.state.day1.kv_clusters.draft(SEED)
    assert (draft.flavor.status, draft.flavor.name, draft.flavor.used) == (
        FlavorStatus.MISSING,
        "none-such",
        None,
    )
    assert draft.problems == ()
    assert draft.sources == KvSources(
        owner="model", configs="model", tuning="none", infra_env="seed"
    )
    content = draft.content or ""
    assert read_provenance(content).spec_name is None
    assert configs_of(content) == ("workers-chrony-configuration", "kubevirt-worker-tuning")
    assert draft.infra_envs == ("r760-mtl-az1",)


async def test_a_flavor_that_cannot_be_read_is_a_problem_never_a_fallback(
    context: Day1Context, support: Any, gitlab: InMemoryGitLab
) -> None:
    await support.push(
        gitlab, support.SPECS, branch="main", file="specs/kv.yaml", content="metadata: [kv\n"
    )
    draft = await context.kv_clusters.draft(SEED)
    assert draft.flavor.status is FlavorStatus.UNREADABLE
    assert draft.content is None
    assert draft.problems[0] == "flavor kv cannot be read: the spec is not valid YAML"
