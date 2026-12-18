"""A replacement taken with a change that rolls the NodePool anyway (ADR-0076, point 3).

When an edit of a cluster file already changes a NodePool's machine configs
or tuning (or adds it), every replacement policy that NodePool still lists
the ``from`` of is offered for it: the review shows each as a ticked
checkbox the person may untick. Never with a change of replicas, owners or
labels only, which would roll every node for an unrelated reason. A
flavor cluster takes a swap only through its flavor's next version, so an
edit never breaks the flavor's lock (ADR-0075, point 2): it is offered none.

The swap is written in the edited text (``cluster_text.edit_values``), so
every other line stays byte for byte; a layout the editor cannot handle
leaves the text as it was and says why.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass

from wingman_day1.domain.cluster_edits import SetConfigs
from wingman_day1.domain.cluster_file import ClusterValues, load_values, read_values
from wingman_day1.domain.cluster_text import edit_values
from wingman_day1.domain.errors import InvalidClusterFileError, UneditableFileError
from wingman_day1.domain.machine_configs import MachineConfigCatalog
from wingman_day1.domain.nodepool_names import rendered_name
from wingman_day1.domain.policies import Policy
from wingman_day1.domain.policy_effects import changed_pools, swapped, swaps


@dataclass(frozen=True, slots=True)
class SwapOffer:
    """One replacement offered for one NodePool the edit already changes."""

    policy: str
    index: int
    """The NodePool's position in the edited file's ``nodepool`` list."""
    nodepool: str
    """The NodePool the chart renders for it."""
    replaced: tuple[str, ...]
    """The names it drops."""
    added: tuple[str, ...]
    """The names it lists instead (none when the NodePool already lists the target)."""
    network: bool
    """A network-config replacement: riskier, a template that does not fit the NICs."""


@dataclass(frozen=True, slots=True)
class SwapReview:
    """The offers for an edit, and the edited text with the chosen ones written."""

    offers: tuple[SwapOffer, ...]
    content: str
    flavor: str | None = None
    """The flavor the cluster follows: no offer, its next version carries the swap."""
    uneditable: tuple[str, ...] = ()
    """Why the chosen swaps could not be written; ``content`` is then the edit as sent."""


def offers_for(
    policies: Sequence[Policy],
    before: ClusterValues | None,
    after: ClusterValues,
    *,
    cluster_name: str,
    catalog: MachineConfigCatalog,
) -> list[SwapOffer]:
    """Each replacement for each NodePool of ``after`` the edit changes, by policy then NodePool."""
    changed = changed_pools(before, after)
    found: list[SwapOffer] = []
    for policy in policies:
        replace = policy.spec.replace
        if replace is None or not changed:
            continue
        for swap in swaps(replace, after, cluster_name=cluster_name, catalog=catalog, only=changed):
            pool = after.nodepools[swap.index]
            entry = {"name": pool.name, "infraEnvName": pool.infra_env_name}
            found.append(
                SwapOffer(
                    policy=policy.name,
                    index=swap.index,
                    nodepool=rendered_name(entry, cluster_name=cluster_name)
                    or f"nodepool[{swap.index}]",
                    replaced=swap.replaced,
                    added=tuple(n for n in swap.after if n not in swap.before),
                    network=replace.network_config is not None,
                )
            )
    return found


def with_swaps(
    content: str,
    chosen: Collection[SwapOffer],
    policies: Sequence[Policy],
    *,
    cluster_name: str,
    catalog: MachineConfigCatalog,
) -> str:
    """``content`` with every ``chosen`` swap written; ``UneditableFileError`` when it cannot be.

    Several replacements on one NodePool are done one after the other, in
    policy order, and written as one change of its ``configs``.
    """
    if not chosen:
        return content
    values = read_values(load_values(content))
    by_name = {p.name: p for p in policies}
    edits: list[SetConfigs] = []
    for index in sorted({offer.index for offer in chosen}):
        names = values.nodepools[index].configs
        for offer in sorted((o for o in chosen if o.index == index), key=lambda o: o.policy):
            replace = by_name[offer.policy].spec.replace
            if replace is not None:
                names = swapped(replace, names, cluster_name=cluster_name, catalog=catalog) or names
        edits.append(SetConfigs(index, tuple(names)))
    return edit_values(content, edits)


def review(
    content: str,
    before: ClusterValues | None,
    policies: Sequence[Policy],
    *,
    chosen: Collection[tuple[str, int]] | None,
    cluster_name: str,
    catalog: MachineConfigCatalog,
) -> SwapReview:
    """The offers for an edit to ``content``, and ``content`` with the ``chosen`` ones written.

    ``chosen`` is ``(policy, NodePool index)`` pairs; ``None`` takes every
    offer (the review's checkboxes start ticked). An edit that does not
    parse is offered nothing: the edit itself is refused elsewhere.
    """
    try:
        after = read_values(load_values(content))
    except InvalidClusterFileError:
        return SwapReview((), content)
    offers = offers_for(policies, before, after, cluster_name=cluster_name, catalog=catalog)
    picked = [o for o in offers if chosen is None or (o.policy, o.index) in chosen]
    try:
        written = with_swaps(content, picked, policies, cluster_name=cluster_name, catalog=catalog)
    except UneditableFileError as exc:
        return SwapReview(tuple(offers), content, uneditable=(str(exc), *exc.problems))
    return SwapReview(tuple(offers), written)
