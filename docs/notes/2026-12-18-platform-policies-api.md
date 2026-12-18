# Platform policies: the API the web reads (2026-12-18)

What day1 adds for platform policies, files in the day1 repo. Decision and
reasons: ADR-0076. Every route is an admin's: a viewer gets `403 FORBIDDEN`
before anything is read (ADR-0067).

## A policy, as sent and returned

A policy is sent and returned in its file's shape, `policies/<name>.yaml`:

```json
{
  "apiVersion": "wingman.io/v1",
  "kind": "Policy",
  "metadata": {"name": "max-nodes-per-cluster", "description": "A hosted cluster has at most 40 nodes."},
  "spec": {"limit": {"measure": "cluster-nodes", "max": 40}}
}
```

`spec` holds exactly one of:

- `limit`: `measure` (`cluster-nodes`, a cluster file's replicas summed;
  `mce-servers`, the servers server-scan registers to the MCE) and `max`
  (1 to 100000);
- `replace`: exactly one of `machineConfig: {from, to}` (config names;
  `nm-conf` is refused, it is the network config) and `networkConfig:
  {fromHardware: [...], toHardware}` (hardware types, `generic` for the
  generic template), and an optional `deadline` (`YYYY-MM-DD`).

Any other key, measure or kind is a `422 VALIDATION_ERROR` whose
`details` name the path (`spec.limit.measure`).

## `GET /api/day1/policies`

Every file under `policies/`, by name, with what it finds today:

```json
[
  {
    "name": "max-servers-per-mce",
    "kind": "limit",
    "summary": "mce-servers ≤ 20",
    "policy": {"apiVersion": "wingman.io/v1", "kind": "Policy", "metadata": {}, "spec": {}},
    "last_commit_id": "3f2a…",
    "load_error": null,
    "load_problems": [],
    "problems": [],
    "measured": 8,
    "over": [{"name": "ocp4-prod-mce-site1-a", "site": "site1", "mce": "ocp4-prod-mce-site1-a", "count": 23}],
    "unmeasured": null,
    "on_from": [],
    "flavors": [],
    "defaults": false,
    "overdue": false
  }
]
```

- A limit: `measured` (clusters or MCEs counted) and `over`, the most first
  (for `cluster-nodes`, `name` is the cluster and `mce` its MCE). With
  `mce-servers` and no answer from server-scan, `unmeasured` says why and
  nothing is `over`: unknown, never zero.
- A replacement: `on_from`, each cluster whose NodePools still list `from`
  (`{cluster, site, mce, nodepools, flavor}`; with a `flavor`, its swap comes
  through the flavor's next version); `flavors`, the flavors that still
  list it; `defaults`, whether `nodepool-defaults.yaml` does; `overdue` past
  its `deadline`.
- `problems`: what `mc-files/` says against it (a `to` that is gone, a
  hardware type with no template): it loads, but a save is refused.
- A file that does not parse: `kind`, `policy` `null`, `load_error` and
  `load_problems`; it limits and replaces nothing.

## `POST /api/day1/policies/preview`

Body: a policy. The same answer for the policy as if it were saved, plus
`exists` (a policy of that name is in the repo). Nothing is written; what
`mc-files/` lacks is in `problems`, not a 422, so the form shows it live.

## `GET /api/day1/policies/{name}`

One policy, as in the list; `404 NOT_FOUND` when there is none.

## Writes: `POST`, `PUT /{name}?last_commit_id=`, `DELETE /{name}?last_commit_id=`

Each opens one merge request in the day1 repo and answers the MR (`201` for
a create, `200` otherwise, the `MRDetail` shape every write returns):

- title `[Wingman/Day1] Create policy <name>` (`Update`, `Delete`), labels
  `wingman`, `day1` and the action, footer `Resource: policy/<name>`
  (ADR-0007);
- `422 VALIDATION_ERROR` when `mc-files/` lacks `to` or a hardware type, or
  a `PUT` names another policy (no rename); `409 ALREADY_EXISTS` for a
  create of a name in use; `409 REVISION_CONFLICT` when the file moved
  since `last_commit_id`; `404 NOT_FOUND` for an edit or removal of none.

The MR is approved by another admin in Approvals, like a flavor's; a
viewer's Approvals never lists it. An edit of the file in review must
still be a valid policy.

## A limit refuses growth (stage b)

A write that takes a cluster or an MCE over a limit, or further over it,
answers `422 VALIDATION_ERROR` with `detail` `cluster <name> would grow over
a limit policy` (or `MCE <name>`) and one line per policy in
`details.problems`:

```
policy max-nodes-per-cluster: cluster ocp4-prod-lark-site1 would have 47 nodes (it has 46), over the maximum of 40
```

- `cluster-nodes`: `POST /clusters/preview` and `POST /clusters` (a new
  cluster has nothing before, so `(it has …)` is left out), `PATCH
  /clusters/{name}`, `PUT /approvals/{iid}` for a cluster file, `POST
  /clusters/{name}/scale`, `POST /seeds/{seed}/kv-clusters`. The count is
  every NodePool's `replicas`, summed as the chart renders them (none
  written is 1).
- `mce-servers`: `POST /inventory/mces/{mce}/infra-envs/{infra_env}/add-servers`,
  counting the servers server-scan registers to the MCE plus the `count` or
  the servers named. With such a limit, server-scan not answering is `502
  DEPENDENCY_UNAVAILABLE`, and nothing starts.

Shrinking, or any change that does not grow the count, passes.

## `GET /api/day1/clusters/{name}/policies?site=&mce=`

```json
{"cluster": "ocp4-prod-lark-site1", "nodes": 46, "limits": [{"policy": "max-nodes-per-cluster", "max": 40, "over": true}]}
```

`nodes` is `null` when the file does not parse. The cluster page shows
`46 / 40 nodes` under its header when a limit is `over`, else nothing.

## Replacements in the pickers (stage c): `GET /api/day1/machine-configs`

Gains `replacements`, one entry per config or hardware type a replacement
policy replaces:

```json
"replacements": [
  {"policy": "chrony-to-ntp", "kind": "machine-config", "from": "workers-chrony-configuration", "to": "worker-ntp-configuration", "deadline": "2027-03-31"},
  {"policy": "generic-network", "kind": "network-config", "from": "dell", "to": "generic", "deadline": "2027-06-30"}
]
```

The web offers `to` and not `from` for a new pick, fills a new nodepool's
defaults with `to`, and marks an entry that still lists `from`.

## `POST /api/day1/clusters/{name}/policy-swaps?site=&mce=` (stage c)

Body `{"content": "<the edited file>", "chosen": [{"policy": "...", "nodepool": 0}] | null}`.
Nothing is written to GitLab:

```json
{
  "offers": [
    {"policy": "chrony-to-ntp", "nodepool": 0, "name": "prod-lark-site1-dell-r660-site1-128c-1024gb-5tb",
     "replaced": ["workers-chrony-configuration"], "added": ["worker-ntp-configuration"], "network": false}
  ],
  "content": "<the edited file with the chosen offers written>",
  "flavor": null,
  "uneditable": []
}
```

- An offer per replacement policy and NodePool of the edited file whose
  configs or tuning the edit changes, or that it adds (matched with the
  file on main by name and InfraEnv); a change of replicas, owners or
  labels alone has none. `added` is empty when the NodePool already lists
  the target.
- `chosen: null` writes every offer (the review's checkboxes start
  ticked); a list writes those. Several on one NodePool are one change of
  its `configs`, every other line kept byte for byte.
- A flavor cluster: no offer, `flavor` names it (its next version carries
  the swap, ADR-0075 point 2). An edit that does not parse: no offer.
- `uneditable`: why the chosen offers could not be written (a layout the
  editor does not handle); `content` is then the edit as sent.

The review sends the answer's `content` as `PATCH /clusters/{name}`'s
`updated_yaml`.

## Pending replacements and Apply (stage d)

`GET /api/day1/clusters/{name}/policies` gains:

```json
"pending": [
  {"policy": "chrony-to-ntp", "source": "workers-chrony-configuration", "target": "worker-ntp-configuration",
   "deadline": "2027-03-31", "overdue": false, "network": false,
   "nodepools": [{"policy": "chrony-to-ntp", "nodepool": 0, "name": "...", "replaced": ["..."], "added": ["..."], "network": false}]}
],
"flavor": null
```

One entry per replacement whose `from` a NodePool still lists; `overdue`
past its `deadline`; `flavor` the flavor the cluster follows (its next
version carries the swap, so the page links it instead of Apply).

`POST /api/day1/clusters/{name}/policies/{policy}/apply?site=&mce=`, body
`{"last_commit_id": "..."}`: `201` with the MR (`[Wingman/Day1] Modify
cluster <name> to policy <policy>`), which swaps the replacement on every
NodePool that lists it and passes every check an edit does. `422` for a
flavor cluster and when nothing on the cluster lists what the policy
replaces; `404` for a policy that does not exist; `409` when the file
moved since `last_commit_id`.
