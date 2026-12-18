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
