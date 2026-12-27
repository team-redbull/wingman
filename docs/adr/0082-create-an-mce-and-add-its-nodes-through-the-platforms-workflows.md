# ADR-0082: Create a Customer MCE, and add a node to an MCE or a seed, through the platform's workflows

Date: 2026-12-27
Status: Proposed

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

## Decision

Wingman starts both workflows and shows their runs. It re-implements none of
their steps, and still writes no site or MCE folder itself.

1. **Create MCE** on Customer MCEs becomes real, replacing the preview. It
   asks for the site, the lifecycle and, folded away, the MCE's `values.yaml`.
   The name, `ocp4-<lifecycle>-mce-<site>-<id>`, takes the next free letter.
   The OpenShift version and the node sizes are the site profile's: the
   workflow takes no version, and Wingman sends no `install_config`.
2. **Add node** on an MCE's or a seed's panel in Inventory Management adds one
   server to the cluster itself. That is not Install servers, which makes
   servers Agents for hosted clusters. The person picks a free server and
   types its install disk: the workflow has no default, since a wrong disk is
   wiped, and Wingman does not guess one. A server whose name puts it at
   another site is never offered; one whose name gives no site is offered with
   a note.
3. **Each has a setting, off by default**: `DAY1_CREATE_MCES` and
   `DAY1_ADD_MCE_NODES`. Each needs the platform's workers deployed: one on
   the hub to create, one inside every MCE or seed to add a node. Wingman
   cannot see whether a cluster's worker runs; without it a run waits.
4. **Admins only**, under the change freeze (ADR-0079), never retried
   (ADR-0006), logged, and sent with `requested_by`: the user's name.
5. **The runs are shown where the thing is**: a create on Customer MCEs, with
   its step and its merge request; a node's in Inventory's Runs.
6. **No Create seed.** The workflow takes only the name of a Customer MCE for
   a cluster with a day1 folder, and refuses a seed's.

### The API (`apps/day1-service`)

| Route | Answers |
| --- | --- |
| `GET /api/day1/mce-runs` | `{create: {available, detail}, add_node: {available, detail}, runs: [...]}`; with no orchestrator, both unavailable and no runs |
| `POST /api/day1/sites/{site}/mces` | body `{name, values?}`; `202 {workflow_id}` |
| `GET /api/day1/mces/{mce}/node-candidates` | `{mce, site, servers: [{name, vendor, model, health, reachable, site, reason}]}`; `reason` null = offered |
| `POST /api/day1/mces/{mce}/nodes` | body `{server_name, root_device, bond_mode?}`; `202 {workflow_id}` |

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

## Consequences

- **The MCE's merge request is reviewed in GitLab**, not in Approvals: that
  page lists Wingman's own and provision-cluster's. The create's row links to it.
- The orchestrator says who asked for a create only once it ends, so a running
  create may show nobody.
- It needs orchestrator v0.1.129 or later. One without the upi-lifecycle
  routes answers 404: Wingman says it has no such workflow yet, and that
  nothing was started.
- The `mce-servers` limits (ADR-0076) count an MCE's Agents, so they do not
  refuse a node of the MCE itself.
