# ADR-0074: A KV cluster's Nodes tab lists the VMs it runs, read from its own server-scan collector, and where each one is now

Date: 2026-12-04
Status: Accepted

## Context

A KV cluster is a hosted cluster on a seed whose bare-metal workers run
KubeVirt (ADR-0067). Its own nodes already show on its Nodes tab like any
cluster's (ADR-0038). What an admin could not see is what those nodes are
for: the VMs it builds for the tenants.

The user (2026-12-04): "In each KV cluster I would like to see the nodes he
is creating and where they are at; it should be visible inside the
ServerScanner." And, asked which nodes: the VMs the KV cluster creates (the
tenants' worker nodes it runs), and where each one is now.

### What the platform does with a VM

The platform's procedures (the kubevirt-workflows docs, `21-create-vm.md`,
and the naming convention):

1. **create-vm**, a child of add-server-to-mce for a KubeVirt InfraEnv
   `<flavor>-kv<cpu>-<zone>`, builds one VM on the oldest KV cluster of the
   zone that fits: `ocp-<flavor>-kv<cpu>-<site>-<serial>`, `<cpu>` vCPUs and
   `<cpu> × 7.5` GiB, labelled with its KV cluster and the run that made it.
2. **kubevirt-redfish** on the KV cluster serves it as a Redfish system, and
   that KV cluster's own server-scan **KUBEVIRT collector** lists it.
3. **add-server-to-mce** installs it into a Customer MCE's InfraEnv; herzi then
   hands it to a tenant cluster's NodePool.

server-scan's membership jobs then say where it is, as for any server:
`AVAILABLE`, `INSTALLED_TO_INVENTORY` with the MCE, or `INSTALLED` with the
cluster and the MCE.

### What server-scan offers (team-redbull/server-scan, read at v6.6.0 and on `main`)

- **One collector per KV cluster** (its ADR-0060): every server it reports
  carries `manager_id` `mgr_kubevirt_<slug>`, the slug its configured cluster
  name lowercased, each run of characters outside `[a-z0-9-]` one `-`, edge
  dashes dropped (`kubevirt_cluster_slug`). That name must be the one the KV
  cluster's own nodes are reported under by its membership job (its ADR-0059),
  which Wingman already knows is either the HostedCluster's name
  (`ocp4-<clusterName>`) or the bare `clusterName` (ADR-0038, `servers.py`).
- **`GET /api/v1/servers?manager_id=<id>`**: exactly that collector's servers,
  keyset-paged (`cursor`, `page_size` up to 200 by default), each a
  `ServerSummary` with its identity, health, maintenance, staleness and its
  whole `openshift` membership.
- **The node a VM runs on**, `vm_host {cluster_name, node_name}` (its
  ADR-0059), is stored on the VM but served only by `GET /servers/{id}` and
  resolved by `GET /servers/{id}/vm-host`: not on the list's items, nor on
  `/servers/rows`. The rows carry no `manager_id` either, so they cannot tie a
  VM to its KV cluster.

## Decision

### 1. One read per collector, through the existing port

`ServerInventory.managed_by(manager_id)` (server-scan's port, adapter, cache
and fake; no new client, no new setting): every page of
`GET /api/v1/servers?manager_id=`, 200 a page, at most 2,000 servers
(`MANAGER_SERVERS_LIMIT`; a KV cluster has at most 40 workers, ADR-0069), past
which the answer says `truncated`. Each page is one call counted as
`server_scan` `list_manager_servers` (ADR-0010; no label carries the id). The
answer is cached per id for `DAY1_CACHE_TTL_SECONDS` like the rows; a failure
is not cached and is `ServerScanUnavailableError` (`502`), never an empty
list (ADR-0004). An id server-scan has nothing under is an empty answer.

### 2. Which collector is the KV cluster's: both names, at once

day1 computes `mgr_kubevirt_<slug>` of both names the KV cluster's nodes may
be reported under, the HostedCluster's first, then the bare `clusterName`
(`domain/kv_vms.py` `manager_ids`, its slug mirroring server-scan's and held
to its cases), reads both at once and joins them (a VM once by its id). The
answer says which ids were asked (`manager_ids`) and which held VMs
(`matched`), so a deployment whose collector is named otherwise sees why it
has none. In production (`DAY1_CLUSTER_NAME_STRIP_PREFIX=ocp4-`) the
HostedCluster's name is the file stem.

### 3. Where each VM is, its size, and the counts

| server-scan's state | The VM is (`place`) |
|---|---|
| `INSTALLED` | `in_cluster`: a node of the tenant cluster `cluster` on the Customer MCE `mce` |
| `INSTALLED_TO_INVENTORY` | `spare`: a spare Agent in the Customer MCE `mce`'s inventory |
| anything else (`AVAILABLE`) | `not_installed`: created, in no MCE yet |

The tenant cluster is matched to its file in the day1 repo by either name its
nodes go by (each file's stem through `HostedClusterNaming`, no file read; a
name two files share matches neither), and is then a link. Its size is its
name's (`kv32` is 32 vCPUs and 240 GiB; a name off the convention has none).
Health, maintenance, staleness, reachability and a contested claim are
server-scan's. The counts: in all, per place, per Customer MCE (nodes, spares,
tenant clusters) and per tenant cluster.

### 4. The KV node: shown when server-scan's list carries it

`vm_host.node_name` is read from each list item when present, so the page
names the node a VM runs on the day server-scan adds it to `ServerSummary`;
until then no node is shown, and no read is made per VM. Proposed to
server-scan as the follow-up: `vm_host` (names only, already stored on the
document) on its `ServerSummary`.

### 5. The route: an admin's, a KV cluster's only

`GET /api/day1/clusters/{name}/kv-vms?site=&mce=` (`AdminUser`): a viewer's
`403` comes before anything is read and is the same for every name (ADR-0067,
ADR-0068). Without `SERVER_SCAN_URL` it is `501 FEATURE_DISABLED`; a cluster
that is not a KV cluster is `422 VALIDATION_ERROR` before server-scan is asked;
a missing one `404`. It needs no live status: server-scan only.

### 6. The web: below the KV cluster's own nodes

A KV cluster's Nodes tab has, below its own nodes and with live status off
too, the VMs it runs: one summary line ("14 VMs: 10 in 4 tenant clusters,
3 spare in 2 MCEs' inventories, 1 not installed yet"), then each Customer MCE
with its tenant clusters and its spares, then the VMs not installed yet; each
VM one row (its name opening it in server-scan's UI, its size, health, flags,
its KV node when known). A tenant cluster's page and a viewer never ask.

### 7. The fake fleet

`dev/fleet-fixtures/kv-vms.yaml` holds the two fixture KV clusters' VMs in
server-scan's list shape: `-a`'s collector named like its HostedCluster, its
running VMs carrying `vm_host` (what the follow-up would give), `-b`'s by the
bare `clusterName` with none (today's list). They are not in the fake rows,
so the other demos stay as they are.

## Alternatives rejected

- **A detail call per VM** (`GET /servers/{id}` or `/vm-host`) for its node:
  one request per VM on every read, for a list that can hold hundreds; the
  node waits for the list to carry it instead.
- **Reading the KV cluster itself** (its VirtualMachines, with credentials
  taken from the seed for the hosted cluster's API): a new adapter and a
  credential per KV cluster, for what server-scan already collects; Wingman
  reads the platform's records and keeps extras thin.
- **The fleet rows filtered by vendor or name**: the rows have no
  `manager_id`, so a VM cannot be tied to the KV cluster that runs it.
- **Asking server-scan to change first** (`vm_host` on the summary) before
  showing anything: where each VM is needs no change; only its KV node does.
- **One name only**: server-scan requires the collector's name to be the
  membership job's, and Wingman sees both forms written; asking both costs one
  more cached read and needs no setting.
- **A page or Inventory Management section of its own**: one view per thing;
  the KV cluster's page is where its nodes are.

## Consequences

- An admin sees, per KV cluster, every VM it runs, which tenant cluster or
  MCE inventory each is in, and the ones not installed yet; the counts are
  server-scan's as of its last collection and membership runs.
- Each open KV cluster page costs two cached reads per TTL per replica, up to
  ten pages each.
- A KV cluster whose collector is named neither way shows no VMs and says
  which ids were asked.
- The fill order on Seeds & KV Clusters (ADR-0069 §3) still reads workers,
  not VMs: counting VMs there is a later choice.

## Verification

- `apps/day1-service/tests/unit/domain/test_kv_vms.py`: the slug and manager
  ids (server-scan's own cases), both names asked, a VM's size, its place, the
  tenant cluster matched by either name, the order and the counts.
- `apps/day1-service/tests/integrations/server_scan/unit/infrastructure/test_server_scan_managed.py`:
  the paged read, the limit, a run of empty pages, `vm_host` when present,
  malformed and refused answers as unavailable, the metric, the cache per id,
  the fake and its fixture.
- `apps/day1-service/tests/api/test_kv_vms_api.py`: both fixture KV clusters
  (the HostedCluster's id matched for `-a`, the bare one for `-b`), a tenant
  cluster's `422`, a viewer's `403` the same for every name with server-scan
  never asked, `501` without server-scan, `502` when it fails, truncation.
- `apps/web/lib/kv-vms.test.ts` and `apps/web/e2e/tests/kv-cluster-vms.spec.ts`:
  the grouping and the summary's words; the section on a KV cluster's Nodes
  tab, none on a tenant's, never for a viewer.

## Amendment (2026-12-05): server-scan lists the node; the words say "available"

- **server-scan 7.9.0 carries `vm_host` and `server_type` on `GET
  /api/v1/servers` items** (team-redbull/server-scan PR #55, merged 2026-12-04),
  so point 4's follow-up is done: each running VM shows its KV node with no
  Wingman change. Verified on the lab on 2026-12-05: a KubeVirt collector run
  once for `ocp4-prod-kv-site1-az1-a` listed its six VMs, and the running one
  read "on <the lab's control-plane node>"; the test was undone afterwards.
- **A VM in an MCE's inventory is said to be "available"**, not a "spare"
  (the user's word, as for an InfraEnv's free Agents in ADR-0072's 2026-12-04
  amendment): "Available in the inventory", "3 available in 2 MCEs'
  inventories". The API's names (`place: spare`, `spares`) are unchanged.

