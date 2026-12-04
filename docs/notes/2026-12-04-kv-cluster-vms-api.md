# A KV cluster's VMs: the API the web reads (2026-12-04)

What day1 adds so a KV cluster's Nodes tab can show the VMs it runs for the
tenants and where each one is now. Decision and reasons: ADR-0074. The KV
cluster's own nodes stay the Nodes tab's read
([2026-11-11-cluster-nodes-api.md](2026-11-11-cluster-nodes-api.md)).

## `GET /api/day1/clusters/{name}/kv-vms?site=&mce=`

Admins only: a viewer gets `403 FORBIDDEN` before anything is read, the same
for every name (ADR-0067, ADR-0068). `site` and `mce` are the cluster page's,
as for its other reads.

| Status | When |
|---|---|
| `200` | The VMs (below); none is an answer, with `matched` empty |
| `404 NOT_FOUND` | No such cluster |
| `422 VALIDATION_ERROR` | The cluster is not a KV cluster (server-scan is not asked) |
| `501 FEATURE_DISABLED` | `SERVER_SCAN_URL` is empty: the web shows one muted line |
| `502 DEPENDENCY_UNAVAILABLE` | server-scan could not be read: the VMs are unknown, never none |

No live status is needed: the VMs are server-scan's only. day1 reads
`GET /api/v1/servers?manager_id=<id>` for both ids below, every page, through
its server-scan cache (`DAY1_CACHE_TTL_SECONDS`), at most 2,000 servers an id.

```json
{
  "cluster": "ocp4-prod-kv-site1-az1-a",
  "hosted_cluster": "ocp4-prod-kv-site1-az1-a",
  "manager_ids": ["mgr_kubevirt_ocp4-prod-kv-site1-az1-a", "mgr_kubevirt_prod-kv-site1-az1-a"],
  "matched": ["mgr_kubevirt_ocp4-prod-kv-site1-az1-a"],
  "limit": 2000,
  "truncated": false,
  "counts": {
    "total": 14, "in_clusters": 10, "spares": 3, "not_installed": 1,
    "clusters": 4, "mces": 2,
    "by_mce": [{"mce": "ocp4-prod-mce-site1-a", "in_clusters": 8, "spares": 2, "clusters": 3}],
    "by_cluster": [{"cluster": "ocp4-prod-heron-site1", "mce": "ocp4-prod-mce-site1-a", "vms": 4}]
  },
  "vms": [
    {
      "id": "srv_00000000000000000000000000009a01",
      "name": "ocp-c200-kv32-site1-a7k2m9qd",
      "url": "<SERVER_SCAN_UI_URL>/servers/srv_00000000000000000000000000009a01",
      "place": "in_cluster",
      "state": "INSTALLED",
      "cluster": "ocp4-prod-heron-site1",
      "cluster_ref": {"name": "ocp4-prod-heron-site1", "site": "site1", "mce": "ocp4-prod-mce-site1-a"},
      "mce": "ocp4-prod-mce-site1-a",
      "size": {"flavor": "c200", "size": "kv32", "cpus": 32, "memory_gib": 240.0},
      "health": "HEALTHY",
      "maintenance": false,
      "stale": false,
      "reachable": true,
      "contested": false,
      "contested_with": null,
      "node": "ocp-dell-r760-site1-64c-512gb-dlfake0901",
      "last_seen_at": "2026-12-04T06:00:02+00:00"
    }
  ]
}
```

- **`manager_ids`**: the KV cluster's KubeVirt collector ids day1 asked,
  `mgr_kubevirt_<slug>` of the HostedCluster's name, then of the bare
  `clusterName` (server-scan's slug: lowercase, each run of other characters
  one `-`, edge dashes dropped). **`matched`**: those that held a VM.
- **`truncated`**: an id holds more than `limit` servers; only the first are
  listed and counted.
- **`place`**: `in_cluster` (server-scan's `INSTALLED`: a node of `cluster`
  on the Customer MCE `mce`), `spare` (`INSTALLED_TO_INVENTORY`: a spare in
  `mce`'s inventory, `cluster` `null`) or `not_installed` (anything else,
  `AVAILABLE` today: created by create-vm, in no MCE; `cluster` and `mce`
  `null`). `state` is server-scan's own word.
- **`cluster`** is the tenant cluster as server-scan names it (the
  HostedCluster's name or the bare `clusterName`); **`cluster_ref`** its file
  in the day1 repo when one has that name, else `null`.
- **`size`**: from the name `ocp-<flavor>-kv<cpu>-<site>-<serial>`, `<cpu>`
  vCPUs and `<cpu> × 7.5` GiB; `null` for a name off the convention.
- **`node`**: the KV cluster's node the VM runs on, read from the item's
  `vm_host.node_name` when server-scan's list carries it (it does not yet:
  `null`), never with a read per VM.
- **The order**: nodes, then spares, then the rest; within each, by MCE,
  tenant cluster (its file's name when known) and name.
- **`counts.by_mce`** by MCE name; **`counts.by_cluster`** by MCE, then
  server-scan's cluster name; a cluster's VMs with no MCE come first.
