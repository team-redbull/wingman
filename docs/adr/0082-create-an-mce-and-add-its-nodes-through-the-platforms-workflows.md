# ADR-0082: Create a Customer MCE, and add a node to an MCE or a seed, through the platform's workflows

Date: 2026-12-27
Status: Accepted 2026-12-28 (the user), with an MCE's page, where Add node is.
Amended 2026-12-28: several nodes at once, named or picked by type and zone;
and a new MCE's values start as another MCE's (both at the end of this
document)

## Context

ADR-0018 made sites and MCEs read-only and left one door open (its
2026-11-24 amendment, item 4): "If a workflow comes to create Customer MCEs,
Create would start it, as every cluster create starts provision-cluster".
The platform's workflows now has two, in its upi-lifecycle domain:

- **`create-upi-cluster`** builds an OpenShift cluster on vSphere. For an MCE
  it checks the day1 folder, reserves the segments, installs, registers the
  cluster in the hub's Argo CD, opens the day1 merge request that adds
  `sites/<site>/mces/<mce>/` and waits for a person to merge it.
- **`add-server-to-upi`** joins one named physical server to such a cluster as
  a Node, booting it from an ISO through its BMC.

The user, 2026-12-27: "maybe we should put it as well inside the wingman. the
option to add a new server to the seed cluster / the MCE cluster / creating
one of them", then "can we add this features to the wingman ?".

A first draft put Add node on the MCE's panel in Inventory Management. The
user, 2026-12-28: "do you think this should be there ? inside inventory
management ? [...] maybe when selecting an MCE we can like see his nodes and
his clusters and maybe some configuration". Inventory Management is about the
servers free for the hosted clusters; a node of the MCE itself is not one.

## Decision

Wingman starts both workflows and shows their runs. It re-implements none of
their steps, and still writes no site or MCE folder itself.

1. **Create MCE** on Customer MCEs becomes real, replacing the preview. It
   asks for the site, the lifecycle and, folded away, the MCE's `values.yaml`.
   The name, `ocp4-<lifecycle>-mce-<site>-<id>`, takes the next free letter.
   The OpenShift version and the node sizes are the site profile's: the
   workflow takes no version, and Wingman sends no `install_config`.
2. **An MCE has a page of its own**, `/mces/<name>`, and so has a seed,
   `/seeds/<name>`: its own nodes, the clusters it hosts (a seed's KV
   clusters) and how the day1 repo sets it up, read-only. A row of Customer
   MCEs, a seed's name on its card and Search open it; the page links to the
   MCE in Inventory Management.
3. **Add node** is beside those nodes and adds one server to the cluster
   itself. That is not Install servers, which makes servers Agents for hosted
   clusters. The person picks a free server and
   types its install disk: the workflow has no default, since a wrong disk is
   wiped, and Wingman does not guess one. A server whose name puts it at
   another site is never offered; one whose name gives no site is offered with
   a note.
4. **The nodes are read from the MCE, or from server-scan, or are unknown.**
   With live status on they are the MCE's own list, as placement reads it:
   role, Ready, cordoned, pods against the most it takes. Otherwise they are
   the servers server-scan has as installed in that very cluster: its physical
   workers, with no state and no pods, and the page says so. When neither
   answers they are unknown, with why; the page never says "none" for that.
5. **Each has a setting, off by default**: `DAY1_CREATE_MCES` and
   `DAY1_ADD_MCE_NODES`. Each needs the platform's workers deployed: one on
   the hub to create, one inside every MCE or seed to add a node. Wingman
   cannot see whether a cluster's worker runs; without it a run waits.
6. **Admins only**, under the change freeze (ADR-0079), never retried
   (ADR-0006), logged, and sent with `requested_by`: the user's name.
7. **The runs are shown where the thing is**: a create on Customer MCEs, with
   its step and its merge request; a node's above the nodes it joins. Each
   stays a day after it ends, a node's until its server is listed as a node.
8. **No Create seed.** The workflow takes only the name of a Customer MCE for
   a cluster with a day1 folder, and refuses a seed's.

### The API (`apps/day1-service`)

| Route | Answers |
| --- | --- |
| `GET /api/day1/mce-runs` | `{create: {available, detail}, add_node: {available, detail}, runs: [...]}`; with no orchestrator, both unavailable and no runs |
| `POST /api/day1/sites/{site}/mces` | body `{name, values?}`; `202 {workflow_id}` |
| `GET /api/day1/mces/{mce}/nodes` | `{mce, source: "hub" \| "server-scan" \| null, detail, nodes: [{name, role, state, pods, allocatable_pods}]}`; `source` null = unknown, `detail` says what is missing |
| `GET /api/day1/mces/{mce}/node-candidates` | `{mce, site, servers: [{name, vendor, model, health, reachable, site, reason}]}`; `reason` null = offered |
| `POST /api/day1/mces/{mce}/nodes` | body `{server_name, root_device, bond_mode?}`; `202 {workflow_id}` |

`role` is `worker`, `infra` or `control-plane`, `state` is `ready`,
`not-ready`, `cordoned` or null. An unknown MCE is a 404.

A run is `{workflow_id, kind: "create" | "add_node", mce, server_name, status,
phase, error, requested_by, merge_request_url, started_at, closed_at}`.
`root_device` is `/dev/<name>` or `/dev/disk/by-path/<ID_PATH>`, the only forms
the installer takes; `bond_mode` is `802.3ad` (the default) or `active-backup`.

## Alternatives rejected

- **Keep the KubeVirt VM preview beside it**: two Create MCE forms, one dead.
- **Send `install_config`**: sizing belongs to the site profile; a form of
  twenty numbers would hide the three choices that matter.
- **Default the disk to `/dev/sda`**: the workflow dropped that default because
  the name can move to another disk between boots.

- **Add node in Inventory Management**, with its runs in Inventory's Runs: it
  put an MCE's own nodes among the servers of its hosted clusters.
- **An empty list when the nodes cannot be read**: it would say an MCE has no
  node.

## Consequences

- **The page shows only what Wingman already reads**: no new setting, no new
  right on an MCE. Its add-ons are not on it yet.
- Another network's copy (ADR-0081) has no nodes, so it has no such page: its
  rows open the MCE's hosted clusters, as before.
- **The MCE's merge request is reviewed in GitLab**, not in Approvals: that
  page lists Wingman's own and provision-cluster's. The create's row links to it.
- The orchestrator says who asked for a create only once it ends, so a running
  create may show nobody.
- It needs orchestrator v0.1.129 or later (v0.1.130 to add nodes, see the
  amendment). One without the upi-lifecycle
  routes answers 404: Wingman says it has no such workflow yet, and that
  nothing was started.
- The `mce-servers` limits (ADR-0076) count an MCE's Agents, so they do not
  refuse a node of the MCE itself.

## Amendment, 2026-12-28: several nodes at once, named or picked

The workflow changed the day after (orchestrator v0.1.130): it takes
`server_names`, up to 20, or picks servers itself by type and zone, and
refuses the single `server_name` Wingman sent. The user: "add the
server_names and lets pick by zone as we are already doing in the install
server to inventory which is good".

1. **The page's button is Add nodes**, and its dialog has Install servers' two
   ways: **Let the pool pick** (how many, of a server type, in a zone or in
   any) and **Choose servers** (up to 20 by name).
2. **Server type and zone are chosen apart.** Install servers picks from an
   InfraEnv, whose name holds both; an MCE's own nodes have no InfraEnv. The
   workflow calls the type `flavor`; Wingman says **server type**, since a
   flavor here is a cluster's.
3. **What can be picked is what server-scan has**: the types of the free
   servers named `ocp-<type>-mtl-<site>-...` at the MCE's site that a node can
   be made of, each with its zones and how many are ready. One with no zone is
   counted only in any zone, since the workflow never takes it for a zone.
   Day1 refuses a pick larger than what is free: its other runs would only
   fail.
4. **One request has one install disk**, wiped at that path on every server of
   it; the dialog says so once there is more than one. Servers whose disk is
   elsewhere go in a request of their own.
5. **One run per server.** A picked one's id has a slot instead of a name, so
   its row shows what it picks from (`r760-mtl-az1`) until the workflow has a
   server. A run still going is therefore always read, however many there are.

`POST /api/day1/mces/{mce}/nodes` takes exactly one of `server_names` or
`server_type` (with `zone?` and `count?`, 1 to 20, one when not said), beside
`root_device` and `bond_mode?`, and answers `202 {started, already_running,
failed, runs}` as Install servers does; `server_name` is a 422. A candidate
gains `server_type` and `zone`, a run gains `pool`.

## Amendment, 2026-12-28: a new MCE's values start as another MCE's

Create MCE asked for the MCE's `values.yaml` as an empty, optional text. The
user: "can the available values to insert be prefilled ? or be looked as a
form ?". An empty file is rarely right: an MCE's file says where its images
come from, its DNS zone and its own name for certificates, and its hosted
clusters are rendered with them.

1. **They are filled in from another Customer MCE**: the site's first of the
   same lifecycle, else another of the site's. **Start from** chooses another
   one, or Empty. The new name replaces that MCE's wherever it stands in a
   value, and follows the site and the lifecycle, edits kept. Another site
   starts again: the first one's values are not its own.
2. **They are fields**, one per value, of the value's own type, or the file
   itself as **YAML**. Comments are not copied: they are about the other MCE.
3. **The keys are the ones the fleet's files set.** Wingman lists no chart key
   of its own, since each deployment's chart has its own. **Add value** offers
   those the file lacks, with what they are at the site first, and takes a
   typed one.
4. **An amber dot marks a value worth a look**: the site's MCEs of the same
   lifecycle have another one, or none there sets the key. It holds nothing.
5. **Nothing is guessed when they cannot be read**: the dialog says so, and
   Create waits while they are being read, so an empty file is never sent for
   want of an answer.

`GET /api/day1/mce-values` (admins) answers `[{site, mce, values, problem}]`,
one per Customer MCE, read from the day1 repo as Helm reads them (through
JSON); a file that cannot be used has its `problem` and no values. What the
site and the platform set above the MCE is not shown: a file there can hold
what is not for a screen. The create's own request is unchanged.

Rejected: **a fixed form of the chart's keys** (it would be wrong wherever the
chart differs), and **sending `install_config`** the same way (sizes stay the
site profile's, as above).
