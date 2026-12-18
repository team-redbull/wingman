# ADR-0038: Cluster nodes come from the MCE by NodePool, joined to server-scan; uninstall starts the platform's workflow

Date: 2026-11-11
Status: Accepted; superseded in part by ADR-0041 (live status reads the hub through the nodes view's cache); amended 2026-11-23 (a cluster's nodes are for admins only); amended 2026-11-23 (3.54.0: an uninstall ends at a free Agent, with no lock); amended by ADR-0067 (a viewer never knows of a KV cluster, a seed or an MCE); amended 2026-12-17 (herzi v2.0.1: the uninstalled server is used, and the replacement is a fresh server); amended by ADR-0078 (proposed: the Nodes tab is gone; a cluster's nodes, an admin's, open from each zone of the Nodepools tab, which a viewer has without nodes)

## Context

The cluster page needed each NodePool's nodes:
- what is there, and what a short pool is missing and why;
- during an update, which node is being worked on;
- each node's server: its health, and a link to it.

The first design (the same day) listed the servers server-scan places in a
cluster. That answers "which servers", but not "which NodePool", "why is a
node missing" or "what is the update doing". Only the MCE hub knows those.

The MCE holds the objects behind each NodePool. They are described, with
upstream sources, in `docs/ecosystem/notes/hypershift-node-state.md`:
- the CAPI Machines and their MachineSets, in the cluster's control-plane
  namespace;
- the AgentMachine each Machine's `spec.infrastructureRef` names;
- the Agent the AgentMachine reserved, whose `agent-install.openshift.io/bmh`
  label names its BareMetalHost, which is server-scan's server.

server-scan is the platform's record of physical servers
(`docs/ecosystem/notes/server-scan.md`). Its `nodes-status` jobs write each
server's `cluster_name`, as the HostedCluster's name or the bare
`clusterName`.

Taking a node out is the platform's `uninstall-server-from-hc` workflow
(`docs/ecosystem/notes/workflows.md` §1a.6). Every refusal after the start
is a FAILED run whose error names the reason, for example
`ClusterMembershipMismatchError` or `ServerNotInServerScanError`.

The user decided (2026-11-11) that **Wingman starts the workflow and shows
its run; the procedure and its checks are the workflow's.** The orchestrator
has no auth and no field for who asked.

## Decision

- **Nodes come from the cluster's MCE, by NodePool**, through the hub access
  live status already has (`CLUSTER_STATUS_ENABLED`, a token per MCE). The
  route answers 501 without it.
  - `HubApi` gains four read-only lists: `machines` and `machine_sets`, always
    as `cluster.x-k8s.io/v1beta1` (4.16 to 4.18 serve nothing newer);
    `agent_machines`; and `agents` in the HostedCluster's
    `spec.platform.agent.agentNamespace`.
  - The token's service account needs `get` and `list` on them (the contract's
    §4; the chart README has the ClusterRole). Without the grant the route
    answers 502, naming the denied path.
  - The view caches the reads for at most 10 s per replica (ADR-0011). Live
    status keeps reading the hub directly (superseded by ADR-0041: live
    status shares the same cache).
- **The join is pure** (`wingman_day1.domain.node_pools`), and each rule of
  `docs/notes/2026-11-11-cluster-nodes-api.md` §1 is one function (a node's
  in `node_states`, a pool's update and problems in `node_pool_updates`, the
  free Agents in `free_agents`, an Agent's server in `agent_servers`):
  - A Machine belongs to the NodePool its `hypershift.openshift.io/nodePool`
    annotation names (`<namespace>/<pool>`).
  - A Machine leads to its AgentMachine, then to the Agent (`status.agentRef`,
    or `spec.providerID`), then to the server. The server is matched by the
    BareMetalHost name, ignoring case (a Kubernetes name is lowercase), then
    by MAC, then by serial.
  - The node's state comes from the first rule that holds: deleting, failed,
    waiting, installing, joining, not ready, ready. `activity` and `current`
    say what the update is doing to it.
  - A waiting Machine says why, from the AgentMachine's reason and the pool's
    Agents. The free-Agent rule is the provider's own (`isValidAgent`), and
    the label selector is applied with Kubernetes' rules.
  - A pool short of Machines gets one `missing` row per Machine it lacks.
  - An in-place update's progress and its degraded node come from the
    condition text (4.19+ operators) or the MachineSet's annotations (4.16 to
    4.18). Both use the same `Total Nodes: n. Upgraded: k` and
    `Node <n> in nodepool degraded: <reason>` texts.
  - Phases, reasons and messages are upstream's strings, passed through.
- **server-scan is optional.**
  - It adds each node's server record, and the `unassigned` servers: those it
    places in the cluster that no Machine leads to.
  - It is read once for the whole fleet (`GET /api/v1/servers/rows`), cached,
    and revalidated with its `ETag`. If it cannot be read, the nodes are
    listed without servers and `server_scan_error` says why.
- **Runs** come from one cached list of the fleet's 200 newest uninstall runs.
  - A server's run is found by its deterministic id, or through server-scan's
    lock. The matched runs are read for their step and error.
  - If the orchestrator cannot be read, the nodes are listed and `runs_error`
    says why.
- **Uninstall** is for admins only.
  - The node's name is typed again, compared ignoring case.
  - Day1 reads the server fresh and checks one thing: a Machine of the cluster
    leads to it, or server-scan places it in the cluster. If not, it refuses
    with 409 `NODE_NOT_IN_CLUSTER`. That check makes the button act on what
    the page showed. Everything else (the MCE, a contested claim, maintenance,
    another run's lock) is the workflow's to check.
  - The start sends `server_names` (one name) and `mce_cluster` (the cluster's
    MCE folder), plus `namespace` when `MCE_INFRAENV_NAMESPACE` is set. Day1
    logs who started it, as the structured event `node_uninstall_started`.
- **A start is a write and is never retried** (ADR-0006).
  - Refused before it was sent, refused by the orchestrator, or any 5xx but a
    gateway's 504: 502 `DEPENDENCY_UNAVAILABLE`, nothing started.
  - Sent without an answer (a read timeout, a dropped connection, a gateway's
    504, an unreadable 202): 504 `AMBIGUOUS_WRITE`; look at the node's run
    first.
  - The orchestrator's 409: 409 `UNINSTALL_ALREADY_RUNNING`.
  - After any start, the cached runs are dropped.
- **Off by default.**
  - The nodes route needs live status.
  - Uninstall needs both `SERVER_SCAN_URL` and `WORKFLOWS_API_URL`.
  - `WORKFLOWS_API_URL` without `SERVER_SCAN_URL` refuses to start
    (ADR-0009), and the chart refuses to render it.
- **`DAY1_FAKE_FLEET=true`** (development only) replaces the MCE hubs,
  server-scan and the orchestrator with fakes from `dev/fleet-fixtures/`.
  The fake MCE is built as Kubernetes JSON and read with the adapter's own
  parsers.

## Why the MCE only, and the in-place limit

Wingman never reads a hosted cluster's own API. That would need each
cluster's admin kubeconfig Secret on the MCE: a credential for every
customer cluster, and so a far larger grant than read-only lists of
Machines and Agents.

So the per-node detail of an InPlace update is not visible. The upgrader
cordons and drains a node, runs the machine-config daemon on it, and
reboots it; that state lives only on the hosted cluster's Nodes. The hub
shows a node only once its reboot makes the Machine's `NodeHealthy` False.
The drain before the reboot, and which node the update takes next, are not
shown, and the contract says so. A Replace rollout is fully visible on the
hub: the deleting Machine's drain step, and the new Machine's install stage.

## Alternatives rejected

- **The nodes from server-scan alone** (the first design): it cannot tell
  NodePools, missing nodes or update progress.
- **Reading the hosted cluster's Nodes** for the in-place detail: it needs
  every cluster's admin kubeconfig (above).
- **Checking the MCE, a contested claim, maintenance or a held lock before
  starting**: the workflow checks these against the MCE itself and reports a
  refusal as a failed run with its reason. A second copy in Wingman would
  drift from the procedure.
- **`GET /api/v1/servers?cluster_name=` per cluster**: it takes one name per
  call.
- **Calling the orchestrator from the browser**: it has no auth and no CORS.

## Consequences

- An operator grants each MCE token the new reads before the nodes view
  works (`docs/upgrade/3.3-to-3.4.md`). Live status works without the grant.
- An empty `unassigned` with server-scan read means every server it places
  in the cluster is a node.
- A failed in-place update names its degraded node; the node being drained
  before a reboot shows as ready until it reboots.
- The run list holds the fleet's 200 newest runs. An older running run is
  found through server-scan's lock; an older finished one is not shown.
- Upstream renames a condition reason or a phase without a Wingman change:
  they are passed through. A renamed annotation or condition type would need
  one, and the source-backed note says where each comes from.
- The web matches two new codes, both 409: `NODE_NOT_IN_CLUSTER` and
  `UNINSTALL_ALREADY_RUNNING`.

## Verification

- `apps/day1-service/tests/unit/domain/test_node_pools.py` and
  `test_selectors.py`: every join rule, the free-Agent rule, both in-place
  formats, the selector's operators and the server match's fallbacks.
- `tests/unit/infrastructure/test_hub_api_machines.py`: the new reads against
  upstream's shapes. A 404 is "not served", a 403 names the path, and
  malformed objects are unavailable.
- `tests/unit/infrastructure/test_fake_mce.py`: the fake MCE fits every
  fixture cluster and server, and each scenario reads as described.
- `tests/unit/application/test_nodes.py` and `tests/api/test_nodes_api.py`:
  - the contract's shapes and codes;
  - server-scan or the orchestrator absent or failing;
  - every uninstall refusal, and the ambiguous start.
- `tests/unit/infrastructure/test_server_scan.py` and `test_workflows_api.py`,
  against `httpx.MockTransport` with the live shapes (read by GET only,
  2026-11-11), and the saved OpenAPI document.
- `tests/repo/test_chart_env_contract.py`: the chart's variables, values kept
  from a 3.3 release included.

## Amendment (2026-11-23): a cluster's nodes are for admins only

The user (2026-11-23) asked that a viewer never see a cluster's nodes, the
servers it runs on. Wingman reads server-scan for its admins; customers sign
in as viewers and see their cluster, its NodePools and their counts, never
the servers behind them. The role still comes from the OpenShift groups in
the session token; nothing else about the nodes view changes.

- **The nodes read is an admin's.** `GET /api/day1/clusters/{name}/nodes`
  takes `AdminUser`, as the uninstall already did. A viewer gets the standard
  `403 FORBIDDEN` problem (`details.role: viewer`), before the MCE is asked,
  so the answer says nothing about the deployment either (live status off is
  a 501 for an admin only).
- **A read that also names servers gives a viewer the same answer without
  them.** The route applies one method of the domain type when
  `user.is_admin` is false:
  - `GET …/scale-run` (ADR-0062), `ScaleRun.without_servers`:
    `result.chosen` and `result.deleting` are empty, the servers, Machines
    and nodes a scale-down took. The NodePools before and after, the totals,
    the live replicas and the workflow's words stay.
  - `GET …/upgrade-run` (ADR-0055), `UpgradeRun.without_proposals`:
    `pending_actions` is empty. A proposal names the object it acts on, which
    may be one of the cluster's nodes, and only admins decide them. The plan,
    the progress (per NodePool, never per node), the agent's verdict, what
    the run waits for and its log stay.
- **Kept as they are, because they name no node:**
  - live status (`/status`, `/status/stream`, `/bulk-status`): NodePools,
    replicas, ready counts and the NodePool's own conditions;
  - `GET …/scale`: the file's NodePools and their locks;
  - `GET /api/day1/upgrades`: one row per cluster;
  - the delete-cluster and provision-cluster runs: the cluster's;
  - placement: free pods and free servers per MCE, counted;
  - Inventory Management (ADR-0057): each MCE's pools, the free servers a
    named install may pick, and the add-server runs are the fleet's servers
    in no cluster, not a cluster's nodes;
  - `GET …/excluded-agent-labels`: the file's NodePools;
  - day2: no read names a server or a node. The Server Scan area was for
    admins already.
- **The workflows' words pass through** (the decision above): an error,
  `waiting_for`, a log line or the agent's diagnosis may name a node.
  Wingman does not parse free text, and a customer needs those words to
  follow an upgrade that waits on them.

- **The web follows the API.** For a viewer the cluster page has no Nodes
  tab (`?tab=nodes` opens the Overview), the Overview's NodePools card lists
  the file's nodepools without their nodes (live status's card keeps the
  ready counts), and nothing points at the tab: the upgrade plan's rolling
  NodePool is plain text, a flavor rollout's held replicas have no Restore
  link. `lib/nodes.ts` sends the nodes read for an admin only, wherever it is
  mounted. The role is known only once the page has mounted (the persisted
  auth store), so until then the tab is drawn as the server drew it: an
  admin's never flickers away, a viewer's goes. Scale lives on the Nodes tab,
  so a viewer no longer sees a NodePool's sizes or its run (ADR-0062).

Verification: `tests/api/test_nodes_api.py` (a viewer's 403, also with live
status off), `test_scale_api.py` and `test_upgrades_api.py` (a viewer's run
is the admin's without those fields); `apps/web/lib/cluster-tabs.test.ts`
and `lib/nodes.test.ts`; the Playwright specs `cluster-nodes.spec.ts` (no
Nodes tab, no inline nodes, no nodes read), `cluster-scale.spec.ts`,
`cluster-upgrade.spec.ts` and `flavor-rollout.spec.ts`.

## Amendment (2026-11-23, 3.54.0): an uninstall ends at a free Agent

The platform's `uninstall-server-from-hc` changed on 2026-11-19 (the
operator; read 2026-11-23 at team-redbull/workflows `29ef001`). A new run
takes the server out of its hosted cluster and **stops once its Agent is
free**: unbound, approved, its BareMetalHost present (`verifying-agent`).
The server stays in its MCE's InfraEnv with its BareMetalHost,
NMStateConfig, Agent and PXE mapping; taking it out of the MCE is
`remove-server-from-mce`, its own route, which Wingman does not start. A new
run **takes no server-scan lock** (the server is never `AVAILABLE` while it
moves). Runs recorded before then still lock the server and end in
`remove-server-from-mce` as an awaited child. The start's request and answer
did not change, so nothing Wingman sends or reads changes.

- **The confirmation says what happens now**: the server leaves the hosted
  cluster and stays in the MCE as a free Agent in its InfraEnv; leaving the
  MCE is another workflow. The NodePool keeps its size and binds a
  replacement, which may be this same server (the run then stops with
  `AgentRetakenError`, in the workflow's words). No longer "then out of the
  MCE … server-scan shows it free".
- **Finding a server's run through server-scan's lock** (Decision, Runs;
  Consequences, an older running run) holds for runs recorded before
  2026-11-19 only. A new run is found by its deterministic id in the run
  list; one older than the list's 200 newest is not shown while it runs.
- **"Another run's lock"** in what the workflow checks (Decision, Uninstall)
  is another workflow's lock: an add-server run's, or a recorded uninstall's.
- **The fake fleet** follows the workflow: a fake run takes no lock, walks
  sample phases ending in `verifying-agent`, and leaves its server
  `INSTALLED_TO_INVENTORY` on its MCE in the fake server-scan; the fake MCE
  frees its Agent (`FakeHubApi.free_server`, which replaces `remove_server`)
  and backfills the Machine, which waits for the free Agent.

Verification: `tests/unit/infrastructure/test_fake_fleet.py` (no lock, the
server in its MCE's inventory at the end) and `test_fake_mce.py` (the freed
Agent, the backfill waiting for it); `apps/web/e2e/tests/cluster-nodes.spec.ts`
(the confirmation's sentences).

## Amendment (2026-11-23, by ADR-0067): what else a viewer never sees

The user (2026-11-23): "KV cluster and MCE seed and MCEs they are for admins
only no viewer should know." The first amendment kept a cluster's nodes from
a viewer; ADR-0067 keeps the platform's own clusters too, with the same
rule: day1 and day2 say it, the web follows.

- **A KV cluster is a missing cluster for a viewer.** Every read that names
  one, its file, status, runs, drift, network and history, answers `404
  NOT_FOUND` with a missing cluster's words, before anything is read; every
  list leaves it out (the clusters, drift, bulk status, the fleet's upgrades,
  a flavor's clusters and rollout, the approvals and the audit's merge
  requests). day2's destinations leave out every MCE and KV cluster.
- **The MCE lists are an admin's.** The sites, the MCEs and seeds, an MCE's
  releases and InfraEnvs, placement and Inventory Management take
  `AdminUser`: a viewer's `403`. "Kept as they are" above no longer holds for
  placement and Inventory Management.
- A tenant's cluster still says its site and MCE.

Verification: ADR-0067's.

## Amendment (2026-12-17): the uninstalled server is used; the replacement is a fresh server

herzi v2.0.1 (ADR-0057's 2026-12-17 amendment) labels every Agent bound to
a tenant cluster `redbull.io/claimed` and, once `uninstall-server-from-hc`
has freed it, treats it as retiring: never supply again, and taken out of
the MCE with `remove-server-from-mce` once that run has finished and
removal is turned on for its pool (`dryRunRemove: false`, herzi's config).
The workflow itself is unchanged: it still ends at a free Agent, and it
labels nothing. The 3.54.0 amendment's "a replacement, which may be this
same server" held before herzi labelled Agents; with the label excluded by
every NodePool (ADR-0065), it no longer does.

- **The confirmation and the docs page say so**: the server stays in the
  MCE as a free Agent, now a used one: no NodePool that excludes the label
  takes it again, and herzi takes it out of the MCE once removal is on for
  its pool. The NodePool binds a replacement from a fresh server of its
  InfraEnv (herzi orders one where none is free). A NodePool that does not
  exclude the label yet may still take it back, and the run then stops
  (`AgentRetakenError`), as the docs page says.
- Nothing Wingman sends or reads changes.

Verification: `apps/web/e2e/tests/cluster-nodes.spec.ts` (the dialog's
words).
