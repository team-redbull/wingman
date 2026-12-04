"""``/api/day1/clusters/{name}/kv-vms``: the VMs a KV cluster runs, and where each is (ADR-0074).

Admins only (``AdminUser``): a viewer never knows of a KV cluster or an MCE
(ADR-0067, ADR-0068), so a viewer's ``403`` comes before anything is read,
the same for every name. Without server-scan the route answers ``501``; a
cluster that is not a KV cluster is ``422``; server-scan failing is ``502``.
Kept apart from ``clusters.py`` so that module stays small (ADR-0056).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from wingman_core.web.auth import AdminUser
from wingman_day1.api.deps import Context, KvVms
from wingman_day1.api.v1.kv_vms_schemas import KvClusterVmsOut
from wingman_day1.api.v1.visible import cluster_ref

router = APIRouter(prefix="/api/day1/clusters", tags=["clusters"])

Site = Annotated[str | None, Query(max_length=63, description="Site folder")]
Mce = Annotated[str | None, Query(max_length=63, description="MCE folder")]


@router.get("/{name}/kv-vms")
async def kv_cluster_vms(
    name: str,
    context: Context,
    user: AdminUser,
    vms: KvVms,
    site: Site = None,
    mce: Mce = None,
) -> KvClusterVmsOut:
    """The VMs the KV cluster runs, from its server-scan collector, by where each one is now."""
    ref = await cluster_ref(context, user, name, site, mce)
    return KvClusterVmsOut.of(await vms.vms(ref))
