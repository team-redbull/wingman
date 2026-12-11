"""Wingman's own checks of an app's deploy config and its OCP-version pins (ADR-0023).

``lint_leaf`` checks one app's layers before an MR and on demand;
:func:`upgrade_check` asks, before day1 moves a cluster to a new version,
which of its charts would fall back to their team default. The checks ported
from the platform's ``render_chain.py`` are in :mod:`wingman_day2.domain.lints`.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence

from wingman_day2.domain import layout
from wingman_day2.domain.clusters import ClusterKind
from wingman_day2.domain.deploy_config import (
    SYNC_POLICY,
    TARGET_REVISION,
    LeafApplication,
    miscased_repourl_keys,
)
from wingman_day2.domain.findings import Finding, Rule, error, info, warning
from wingman_day2.domain.platform import PlannedApp
from wingman_day2.domain.stacks import Layer, LayerRole
from wingman_day2.domain.sync_policy import automated_problem
from wingman_day2.domain.tree import RepoTree
from wingman_day2.domain.yaml_values import YamlProblem


def lint_leaf(
    app: PlannedApp,
    docs: Sequence[tuple[Layer, Mapping[str, object] | None, YamlProblem | None]],
    leaf: LeafApplication,
    tree: RepoTree,
) -> list[Finding]:
    """Wingman's checks on one app's deploy config: ``repourl`` casing, pins, YAML, syncPolicy.

    ``docs`` are the app's existing deploy-config files, parsed (``None`` when absent).
    """
    where = {"team": app.team, "cluster": app.ref.id, "chart": app.chart}
    found: list[Finding] = []
    miscased: list[str] = []
    pins = tree.subdirs(layout.ocp_versions_dir(app.chart))
    for layer, doc, problem in docs:
        if problem is not None:
            found.append(error(Rule.YAML_INVALID, problem.message, path=str(layer.path), **where))
            continue
        if doc is None:
            continue
        for key in miscased_repourl_keys(doc):
            miscased.append(str(layer.path))
            found.append(
                warning(
                    Rule.REPOURL_MISCASED,
                    f"{layer.path} sets `{key}`; the platform reads only lowercase `repourl`, so "
                    "this key is ignored and does not set the chart repo",
                    path=str(layer.path),
                    **where,
                )
            )
        if TARGET_REVISION in doc and layer.role is LayerRole.FLEET and pins:
            found.append(
                warning(
                    Rule.FLEET_PIN_OVERRIDES_OCP_VERSIONS,
                    f"{layer.path} sets targetRevision, which overrides every ocp-versions/ pin "
                    f"of {app.chart} ({', '.join(pins)})",
                    path=str(layer.path),
                    **where,
                )
            )
        if (
            TARGET_REVISION in doc
            and layer.role is LayerRole.CLUSTER
            and app.ref.kind is not ClusterKind.HUB
        ):
            found.append(
                info(
                    Rule.EMERGENCY_PIN,
                    f"{layer.path} pins targetRevision {doc[TARGET_REVISION]!r} for this cluster "
                    "only: an emergency pin that detaches it from the add-on's Sig values and "
                    "their ocp-versions/ pins until removed",
                    path=str(layer.path),
                    **where,
                )
            )
    if not leaf.repo_url:
        hint = f" ({', '.join(miscased)} use a miscased key)" if miscased else ""
        found.append(
            error(
                Rule.REPOURL_MISSING,
                f"no layer of {app.chart}'s deploy config sets a lowercase `repourl`{hint}: "
                f"ArgoCD renders {leaf.name} with an empty repoURL",
                path=str(app.folder),
                **where,
            )
        )
    sync_problem = automated_problem(leaf.sync_policy)
    if sync_problem is not None:
        found.append(
            error(
                Rule.SYNC_POLICY_INVALID,
                f"{leaf.name}: {sync_problem}",
                path=_sync_policy_source(docs) or str(app.folder),
                **where,
            )
        )
    if pins and app.ocp_version and app.ocp_version not in pins:
        found.append(
            warning(
                Rule.OCP_VERSION_PIN_MISSING,
                f"{app.chart} is pinned per OCP version ({', '.join(pins)}) but has no "
                f"{layout.ocp_version_dir(app.chart, app.ocp_version)}/ for this cluster's "
                f"{app.ocp_version}: it falls back to its Sig values",
                path=str(layout.ocp_versions_dir(app.chart)),
                **where,
            )
        )
    return found


def _sync_policy_source(
    docs: Sequence[tuple[Layer, Mapping[str, object] | None, YamlProblem | None]],
) -> str | None:
    """The highest layer whose own ``syncPolicy`` ArgoCD could not take; ``None`` if none."""
    for layer, doc, _ in reversed(docs):
        if doc is not None and automated_problem(doc.get(SYNC_POLICY)) is not None:
            return str(layer.path)
    return None


def upgrade_check(
    apps: Iterable[PlannedApp], tree_of: Mapping[str, RepoTree], to: str
) -> list[Finding]:
    """Charts that would silently fall back to their team default if a cluster moved to ``to``.

    ``ocp-versions/`` folders are keyed by the full version, so each must exist
    before day1 flips ``mastertag``. ``tree_of`` maps each team to its tree.
    """
    found = []
    for app in apps:
        pins = tree_of[app.team].subdirs(layout.ocp_versions_dir(app.chart))
        if pins and to not in pins:
            found.append(
                warning(
                    Rule.OCP_VERSION_PIN_MISSING,
                    f"{app.team}/{app.chart} is pinned per OCP version ({', '.join(pins)}); create "
                    f"{layout.ocp_version_dir(app.chart, to)}/ before the cluster moves to {to}, "
                    "or it falls back to its Sig values",
                    team=app.team,
                    path=str(layout.ocp_versions_dir(app.chart)),
                    cluster=app.ref.id,
                    chart=app.chart,
                )
            )
    return found
