# Ideas

What Wingman could do next, with the reasons and the decisions they wait on.
An idea here is not a plan: it becomes work when it is decided, and then its
decision goes into an ADR (`docs/adr/`) with the code. The ecosystem map and
the phased plan these build on are in `docs/ecosystem/README.md`.

Wingman's direction: the platform's self-service catalog. It already reads
and writes GitLab (day1 and day2). The rest of the ecosystem (server-scan,
the workflows orchestrator, herzi) is read through a port, an adapter and a
fake, the same way (ADR-0001, ADR-0002). Each check or action stays in the
system that owns it; Wingman shows the result and starts the action. **Read
[architecture-fit.md](architecture-fit.md) first**: it is how the team's
architect divides the work between the systems, and every idea here is
checked against it.

## Status

| Status | Meaning |
|---|---|
| **Decided** | The user chose; the work is planned. The file records the choices. |
| **Proposed** | Worth doing; open questions listed in the file. |
| **Blocked** | Waits on access or on another team. |
| **Parked** | Not now; the reason is given. |

## Index

| Idea | Status | File |
|---|---|---|
| Where Wingman sits in the architecture: who owns what, the rules that follow, questions for the architect | Reference | [architecture-fit.md](architecture-fit.md) |
| **One place for the platform**: Servers and Segments inside Wingman behind a top-bar switch, cluster-navigator's data for hosted clusters and MCEs, Wingman picking the MCE, teams authoring add-ons and fleet defaults, one MR per cluster | **Decided** 2026-11-12; the plan, its workstreams and open questions | [single-pane.md](single-pane.md) |
| Flavors v2: machine configs per nodepool, nodepool defaults, enforced locks, owner numbers, importing existing clusters, a redesigned flavor page | **Built** 2026-11-08 (3.3); a few items left for later | [flavors-v2.md](flavors-v2.md) |
| Workflow runs on the cluster page, OCP upgrades (control plane, then workers) and reviewing workflow branches | Proposed | [workflow-runs.md](workflow-runs.md) |
| Servers per hosted cluster from server-scan, why a cluster waits for workers, and moving capacity between clusters | Nodes per cluster by NodePool (why a pool waits, what an update works on) and node uninstall **built** 2026-11-11 ([ADR-0038](../adr/0038-cluster-nodes-from-server-scan-and-the-uninstall-workflow.md)); the rest proposed | [servers-and-nodes.md](servers-and-nodes.md) |
| Day2 permissions per team: a team edits only its own `sigs/<team>` repo | Proposed | [day2-team-permissions.md](day2-team-permissions.md) |
| Common changes as one form each (scale by total, labels, configs, owner), API tokens for automation, a ticket key on every change | Proposed | [self-service-changes.md](self-service-changes.md) |
| A merge gate: approve only when the pipeline passed and the segment is written | Proposed | [merge-gate.md](merge-gate.md) |
| Faster pages: read each repo once per commit (a branch-head check, then one archive when it moved) instead of file by file | **Decided** and built 2026-11-08 (ADR-0035) | [repo-snapshots.md](repo-snapshots.md) |
| A cache shared by every replica (Redis), or affinity per person: what is left after ADR-0041, measured | Proposed: waits on the replica count and on running a Redis | [shared-cache.md](shared-cache.md) |
| Tenants see and request changes for their own clusters (by owner numbers); capacity showback per org unit | Proposed | [owners-and-tenants.md](owners-and-tenants.md) |
| Fleet versions against each MCE's window (who is at the edge, what blocks an upgrade), and pool capacity against the watermarks | Proposed | [fleet-versions-and-capacity.md](fleet-versions-and-capacity.md) |
| Code organisation in five steps: one version helper in core and the web, then the create page, one home per external system and day2's big services, the other big pages and the composition root, typed day2 calls and `useCatalog`, the web's `types/` and `lib/` layout | **Decided** 2026-11-24 (the user's sequence); all five steps done (3.58.1 to 3.80.5) | [code-organisation.md](code-organisation.md) |
| Ready for seeds, KV clusters and VM workers: how Wingman reads a seed's folder and a KV cluster's file today, VM-backed NodePools in placement, Inventory, Scale and upgrades, and what to change first (cluster kinds, the convention's names, VM pools and claimed Agents in placement, zones, the capacity policy page) | Proposed (a review of 3.53.0, 2026-11-23) | [kubevirt-seed-kv-readiness.md](kubevirt-seed-kv-readiness.md) |
| Deleted clusters stay findable: a cluster's file is gone after delete, but its history (who, when, which MR, its last values) is in git; show it | Proposed: read-only, from GitLab history (answers delete procedure question 3, what is kept for audit) | — |
| Audit export: who asked, who approved, what changed, per period, as CSV | Proposed: read-only, from the audit Wingman already builds | — |
| ArgoCD sync and health per cluster | Blocked: Wingman has no ArgoCD access; open question 10 in the ecosystem README (do day1 Applications sync automatically?) | — |
| Release the network segment when a cluster is deleted (start `release-segment` after the delete MR merges) | **Dropped** (user, 2026-11-08): the delete-cluster workflow releases it, as allocation belongs to the day1 workflow; not Wingman's. It releases last, after ArgoCD has pruned and the DHCP scope is gone (architecture-fit.md) | — |
| KubeVirt self-service (`create-vm` and the tenant flows) | Parked until day1 settles (ecosystem plan, phase 5). The platform runs VM workers as Agents of `kv<cpu>` pools ordered by herzi (AD29), so there is no create-vm form to build; what Wingman needs is in the readiness review above | [kubevirt-seed-kv-readiness.md](kubevirt-seed-kv-readiness.md) |
| Rendered preview of a cluster file before the MR | Parked: rendering the values through the chart belongs to the platform-config CI, which runs for every MR whether Wingman opened it or not. Wingman shows that pipeline's result (see workflow-runs.md) | — |
| Node-availability check before create (enough free hosts in the InfraEnv) | Belongs to the create workflow's admission step (not built yet); create never waits for supply. Wingman shows the answer, and a waiting cluster's pool state (servers-and-nodes.md) | — |
| Edit `exclusions.yaml` from the UI | Parked: deferred since the day2 rewrite; few edits a year | — |
| Bulk operations (replicas or an add-on version across many clusters in one MR) | Parked: undecided; flavors v2 sync covers the common case. If built: totals, never deltas | — |
| Notifications (an MR needs approval, was approved, failed) | Parked | — |
| Chart hardening (a values schema, a pinned nginx image) | **Built** 2026-11-14 (3.33.0): nginx stays the one entry point on UBI nginx by digest (ADR-0058); restricted pods with read-only roots; `values.schema.json` and no default image tag (ADR-0059) | — |
| Team questions on `clusterName` and off-convention MCEs | Parked: open questions 2 and 3 in the ecosystem README | — |

## Adding an idea

One file per idea that needs more than a line: the problem in a sentence,
the proposal, what it reads or writes, the open questions, and what it waits
on. Short ones get a row in the index. When an idea is decided, record the
choices and the date in its file; when it ships, its ADR supersedes the
file, and the row links to the ADR.
