"""One cluster and the platform's policies (ADR-0076): ``/api/day1/clusters/{name}/...``.

- ``GET .../policies``: its nodes against each limit, and the replacements
  still pending on it;
- ``POST .../policy-swaps``: the replacements an edit may take with it
  (Edit cluster's review);
- ``POST .../policies/{policy}/apply``: one merge request that takes a
  pending replacement.

Admins only (``AdminUser``): a policy is an infrastructure object, so a
viewer's ``403`` comes before anything is read (ADR-0067). Kept apart from
``clusters.py`` so that module stays small (ADR-0056).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, Query

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context
from wingman_day1.api.v1.cluster_policies_schemas import (
    ApplyIn,
    ClusterPoliciesOut,
    SwapsIn,
    SwapsOut,
)
from wingman_day1.api.v1.schemas import MRDetailOut, change_out
from wingman_day1.api.v1.visible import cluster_ref
from wingman_day1.application.approvals import RepoKey

router = APIRouter(prefix="/api/day1/clusters", tags=["policies"])

Site = Annotated[str | None, Query(max_length=63, description="Site folder")]
Mce = Annotated[str | None, Query(max_length=63, description="MCE folder")]
PolicyName = Annotated[str, Path(min_length=1, max_length=63)]


@router.get("/{name}/policies")
async def cluster_policies(
    name: str, context: Context, user: AdminUser, site: Site = None, mce: Mce = None
) -> ClusterPoliciesOut:
    """The cluster's nodes against every ``cluster-nodes`` limit, and its pending replacements."""
    ref = await cluster_ref(context, user, name, site, mce)
    return ClusterPoliciesOut.of(await context.cluster_policies.for_cluster(ref))


@router.post("/{name}/policy-swaps")
async def policy_swaps(
    name: str,
    body: SwapsIn,
    context: Context,
    user: AdminUser,
    site: Site = None,
    mce: Mce = None,
) -> SwapsOut:
    """The replacements an edit of the file may take, and the edit with the chosen ones written.

    Nothing is written to GitLab: the review sends the answer's ``content``
    as the edit.
    """
    ref = await cluster_ref(context, user, name, site, mce)
    chosen = None if body.chosen is None else {(c.policy, c.nodepool) for c in body.chosen}
    return SwapsOut.of(await context.cluster_policies.swaps(ref, body.content, chosen=chosen))


@router.post("/{name}/policies/{policy}/apply", status_code=201)
async def apply_policy(
    name: str,
    policy: PolicyName,
    body: ApplyIn,
    context: Context,
    user: AdminUser,
    site: Site = None,
    mce: Mce = None,
) -> MRDetailOut:
    """Open the cluster's merge request that takes the pending replacement on every NodePool.

    ``422`` for a flavor cluster (its flavor's next version carries it) and
    when nothing on the cluster lists what the policy replaces.
    """
    ref = await cluster_ref(context, user, name, site, mce)
    result = await context.cluster_policies.apply(
        ref, policy, user=user, last_commit_id=body.last_commit_id
    )
    return change_out(RepoKey.DAY1, result.merge_request)
