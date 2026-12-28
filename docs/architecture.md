# Architecture

The overview a new developer reads first: the processes, the systems around
them, how a user is known, how the code is layered, and how a read and a write
travel. Each part names the ADR that decided it ([docs/adr/](adr/README.md));
the ADR has the reasons. How the platform around Wingman works is
[docs/ecosystem/README.md](ecosystem/README.md); how the team's architect
divides the work between the systems is
[docs/ideas/architecture-fit.md](ideas/architecture-fit.md).

## The processes

Wingman is four Deployments in one namespace and no database: GitLab is its only
store, and everything else it shows is read from the system that owns it.

```mermaid
flowchart LR
  browser([Browser]) --> nginx
  gitlab[(GitLab)] -.->|webhook| nginx
  nginx -->|"/api/auth, /api/day1, /api/webhooks"| day1
  nginx -->|"/api/day2"| day2
  nginx -->|everything else| web["web (Next.js)"]
  day1 -->|add-ons, install MRs| day2
  day2 -->|a cluster's flavor add-ons| day1
  day1 --> gitlab
  day2 --> gitlab
```

| Process | Port | What it does |
|---|---|---|
| nginx | 8080 | The one entry point, behind one Route or Ingress (ADR-0058). It splits the paths above, gzips, holds the timeouts and the body size, passes the status stream through, and answers its own `/healthz`. When day1 or day2 cannot answer, it answers a problem with code `DEPENDENCY_UNAVAILABLE` and the status it met; a service's own answers pass through untouched. |
| web | 3000 | The UI (`apps/web`), in two workspaces: Customers, the tenants' side and all a viewer has, and Infrastructure, an admin's (ADR-0067). Pages run in the browser, which calls `/api/...` by relative paths with TanStack Query. The Next.js server holds no state and never calls the services; `proxy.ts` only redirects on the session cookie (to `/login` without it); the cookie is the session, so `/login` drops a signed-in state the browser kept without it (localStorage `wingman-auth`) instead of going back. |
| day1 | 8001 | `wingman_day1`: hosted clusters, flavors (the specs project), sites and MCEs (read only, ADR-0018), approvals and audit of the day1 and specs projects, login, and every platform system below. |
| day2 | 8002 | `wingman_day2`: add-ons on the hub, MCEs, hosted and UPI clusters (ADR-0020), through the team projects in the sigs group; it reads the day1 project, never writes it. |

day1 calls day2 over HTTP (`DAY2_SERVICE_URL`) for a cluster's installed
add-ons (drift) and for the install MRs a flavor rollout, a sync or an import
needs (ADR-0016, ADR-0044, ADR-0037), with a short-lived session token of its
own, issued for day1 itself, the rollout, or the admin who synced or imported
(`infrastructure/day2/adapter.py`).
day2 calls day1 over HTTP (`DAY1_SERVICE_URL`) for one thing: what a hosted
cluster's flavor lists, before an add-on is removed from it (ADR-0075, point 9),
with a short-lived session it issues for the admin who asked
(`infrastructure/day1_service.py`); beside that, day2 calls nothing but GitLab. Health (`/health/live`, `/health/ready`) and
`/metrics` are on each service's own port, which nginx does not route, so they
are reachable inside the cluster only (ADR-0010, ADR-0054). The chart
(`deploy/helm/wingman/`) also renders the OAuth client and the Quick Links
ConfigMap, mounts the MCE tokens Secret into day1, and, off by default, renders
a ServiceMonitor, alerts and a Grafana dashboard (`docs/ops/metrics.md`). It is
installed by Helm, or deployed by redbull-platform's Argo CD from the copy each
release writes there, its secrets then in an existing Secret
(`secrets.existingSecret`) and the OAuth client made by hand (ADR-0070).

## The systems around Wingman

```mermaid
flowchart LR
  subgraph wingman [Wingman]
    day1
    day2
  end
  day1 --> gitlab[(GitLab)]
  day2 --> gitlab
  day1 --> oauth[OpenShift OAuth]
  day1 --> hubs[MCE hubs]
  day1 --> scan[server-scan]
  day1 --> seg[segments-manager]
  day1 --> orch[workflows orchestrator]
  orch -->|commits, syncs| gitlab
  argo[Argo CD] -->|reads what is merged| gitlab
  argo -->|applies| hubs
```

Only day1 talks to anything but GitLab. Each system it calls has a port, an
adapter and a fake (ADR-0001). server-scan and segments-manager are a package
each under
`apps/day1-service/src/wingman_day1/integrations/` (ADR-0001's 2026-11-17
amendment); the other adapters are in `wingman_day1/infrastructure/`, a
sub-package per system that has more than one module (`workflows/`, `hub/`,
`day2/`), with every fake in `infrastructure/fakes/` (ADR-0056). All are
built in the composition root (the `composition/` package and each
integration's `compose.py`). Wingman needs GitLab,
OpenShift OAuth and the workflows orchestrator, where every create starts
provision-cluster (ADR-0042); every other platform system's switch is off by
default.

| System | Adapter | Switch | What Wingman does with it |
|---|---|---|---|
| GitLab | core's `GitLabHttpAdapter` behind `GitLabPort` (ADR-0002); the in-memory fake `InMemoryGitLab`, held to GitLab by the contract suite (ADR-0005) | `GITLAB_URL`, `GITLAB_TOKEN` (required) | Reads every repo; every change is a merge request (below). No other code reaches GitLab. |
| Argo CD | none | none | Nothing: Argo CD reads the merged files and applies them. Each MCE's ApplicationSet makes one Application per cluster file in `hostedClusters/`, rendered by the hostedclusters-setup chart; day2's ApplicationSets find the team repos' folders. Quick Links only links to each Argo CD (ADR-0052). |
| MCE hubs (Kubernetes API) | `infrastructure/hub/`: `adapter.py` (ADR-0019; its objects parsed in `parse.py`), a token per hub from `MCE_TOKENS_FILE`, an address by `MCE_API_DOMAIN` or per hub (ADR-0045) | `CLUSTER_STATUS_ENABLED` | Read only: HostedClusters, NodePools and InfraEnvs (live status), each cluster's Machines and Agents (the Nodes tab, ADR-0038), the hub's nodes and pods (MCE placement, ADR-0050). |
| OpenShift OAuth | `openshift_oauth.py` | the OpenShift OAuth settings, or dev login | Login only (below). |
| server-scan | `integrations/server_scan/` (`HttpServerInventory` in `infrastructure/adapter.py`) | `SERVER_SCAN_URL`, with `SERVER_SCAN_TOKEN` | Read only, with the viewer token: its servers on the Nodes tab (ADR-0038), placement's spare servers (ADR-0050), Inventory Management's pools (ADR-0057) and, per KV cluster, the VMs its own collector lists (ADR-0074); a node's server links to its page in server-scan's own UI, and the Infrastructure workspace's sidebar to that UI (ADR-0067). Never `/servers/available` or a reservation: those are the workflows'. The version Wingman matches and how to sync: [integrations/server-scan.md](integrations/server-scan.md). |
| segments-manager | `integrations/segments_manager/` (`HttpSegmentLedger` in `infrastructure/adapter.py`) | `SEGMENTS_MANAGER_URL` | Read only, one open GET: a cluster's EPG checked against its file (ADR-0039); the cluster page and the Infrastructure workspace's sidebar link to its own UI. The commit Wingman matches and how to sync: [integrations/segments-manager.md](integrations/segments-manager.md). |
| workflows orchestrator | `infrastructure/workflows/`, one adapter per workflow: `uninstall.py`, `provision.py`, `upgrade.py`, `add_server.py`, `scale.py` | `WORKFLOWS_API_URL` (required), plus each workflow's own switch (next table) | Starts a run and shows it in the workflow's words; never re-implements its procedure, checks or phases. The orchestrator has no auth (accepted); day1 lets only admins start a run and logs who did. |
| cluster-navigator | none | none | Not wired. Its data on the cluster page is planned (`docs/ideas/single-pane.md`, workstream 5). |
| herzi | none | none | No adapter: its add-server runs are in the orchestrator's run list, which Inventory Management shows (ADR-0057). |
| Another network's Wingman | `infrastructure/networks/` (`ThanosReader`, `DirectReader`, `FileReader`) behind `SeriesReader` | `NETWORK_IMPORTS` (and `NETWORK_EXPORT_ENABLED` for its own export) | Read only, over the operator's metrics bridge, or as a file carried over by hand: its export imported into memory every 5 minutes and shown read-only behind the top bar's network switch (ADR-0081, "Other networks" below). |

The workflows Wingman starts. `WORKFLOWS_API_URL` is required: day1 refuses
to start in production without it (ADR-0009, ADR-0042), and in development an
in-memory provision-cluster stands in. Each switch needs it too:

| Workflow | Switch | Where | ADR |
|---|---|---|---|
| `provision-cluster` | none: every create starts it | Create, and a KV cluster's Create on its seed (`mce=<seed>`, ADR-0069) | ADR-0042 |
| `upgrade-cluster` | `DAY1_UPGRADES` | the cluster page, the clusters list | ADR-0055 |
| `uninstall-server-from-hc` | `WORKFLOWS_API_URL` with `SERVER_SCAN_URL` | the Nodes tab | ADR-0038 |
| `add-server-to-mce` | `DAY1_ADD_SERVERS` | Inventory Management | ADR-0057 |
| `create-upi-cluster` | `DAY1_CREATE_MCES` (off by default) | Create MCE on Customer MCEs | ADR-0082 |
| `add-server-to-upi` | `DAY1_ADD_MCE_NODES` (off by default) | Add nodes on an MCE's or a seed's page | ADR-0082 |
| `update-nodepool` | `DAY1_SCALE_NODEPOOLS` (on by default since 3.53.0, with `WORKFLOWS_API_URL`; without it no Scale) | Scale on the Nodes tab | ADR-0062 |
| `delete-cluster` | none: a contract and a panel, 501 until the workflow exists | the delete dialog | ADR-0033 |

`DAY1_FAKE_FLEET` (development only) replaces the MCE hubs, server-scan, the
orchestrator and segments-manager with fakes seeded from `dev/fleet-fixtures/`
(DEVELOPMENT.md). Every call to these systems is counted by `dependency`
(`docs/ops/metrics.md`).

## Who the user is

1. The login page asks `GET /api/auth/config` where to send the browser.
   After the person logs in there, OpenShift's OAuth server sends the browser
   back to `/login` with a code.
2. The page posts the code to `POST /api/auth/callback`. day1 exchanges it for
   an opaque OpenShift token, reads the user and their groups with it once, and
   drops it.
3. The groups give the role: admin (`WINGMAN_ADMIN_GROUPS`) wins over viewer
   (`WINGMAN_VIEWER_GROUPS`); someone in neither is refused, never let in read
   only.
4. day1 issues Wingman's own session token, a short-lived JWT with the
   username, groups and role (`wingman_core.infrastructure.session_tokens`,
   `JWT_EXPIRY_HOURS`). It is signed with `JWT_SECRET_KEY`, which day1 and day2
   share, so either checks it on every request without calling OpenShift or
   each other.
5. The web keeps it in a cookie and sends it as `Authorization: Bearer` on
   every call. Routes take `CurrentUser` (reads) or `AdminUser` (writes) from
   `wingman_core.web.auth`; a few reads are for admins only (Quick Links, the
   platform links), and so is a cluster's nodes, the servers it runs on: a
   viewer's scale and upgrade runs leave them out too (ADR-0038). A viewer
   never knows of a seed, a KV cluster or an MCE (ADR-0067): the sites and
   MCEs, placement and Inventory Management are admins' reads, a KV cluster
   is a missing cluster for a viewer and every list leaves it out, in day1
   and day2 alike (`domain/visibility.py` in each). Nobody approves their own
   change (`403 SELF_APPROVAL`). While a change freeze covers a write, day1
   and day2 refuse it (`423 CHANGES_FROZEN`, ADR-0079): day1 at its one
   merge request writer, its workflow ports and Approvals; day2 at the GitLab
   port its use cases write through, asking day1 for the freezes.

Locally, `DEV_AUTH_ENABLED` with a `DEV_AUTH_SECRET` of 32 or more characters
replaces OpenShift (`POST /api/auth/dev-login`); settings refuse a weak secret.

## The layers

Every package has the same layers, and each may import only the ones before it
(ADR-0001):

| Layer | In core (`wingman_core`) | In a service (`wingman_day1`, `wingman_day2`) | May not import |
|---|---|---|---|
| domain | `domain/`: Git and MR types, `mr_conventions`, users, errors | `domain/`: the rules (names, paths, the cluster file, placement...) | any other layer; httpx, FastAPI, settings, metrics |
| ports | `ports/`: `GitLabPort`, the clock | `ports.py` (day1: `ports/`, a module per area, independent of each other): the service's own protocols | application, infrastructure, the API; httpx, FastAPI |
| application | `application/`: approvals | `application/`: the use cases, over ports only | infrastructure, observability, the API, settings; httpx, FastAPI |
| infrastructure, observability | the GitLab adapter and fake, `TtlCache`, `RepoSnapshots`, session tokens; metrics, logs | `infrastructure/`: adapters (day1: a sub-package per system), their fakes (day1: `fakes/`), the cached repositories | the application, the API; FastAPI |
| web | `web/`: the app factory, auth, RFC 9457 errors (ADR-0004) | `api/`: the FastAPI routers and their dependencies | an adapter or httpx: the API gets them from the composition root |

day1's external systems that Wingman ported code from are packages under
`wingman_day1/integrations/` (`server_scan/`, `segments_manager/`), each with
the same layers inside, as far as it has them: `domain/`, `ports.py`,
`application/`, `infrastructure/` (the adapter, its parser and cache, the
fakes), `api/` and `compose.py`; their tests are in
`tests/integrations/<system>/` (ADR-0001's 2026-11-17 amendment). Wingman's
own features that use their data (the Nodes tab, placement, Inventory
Management, a cluster's network check, the Overview) stay in day1's layers and
import an integration's `domain` and `ports` only. The web has no
counterpart since its Segments and Server Scan areas were removed (ADR-0056's
2026-11-23 amendment): what it shows of those systems' data is a Wingman
feature in `components/<area>/` and `lib/`.

`uv run lint-imports` enforces this with the contracts in `pyproject.toml`
(`[tool.importlinter]`): forbidden contracts for each layer, of day1's and of
every integration's, and independence contracts that keep the
integrations, and day1's ports modules, from importing each other.
`scripts/gate.sh python` runs it.
Only the composition root builds adapters: day2's `main.py`, and day1's
`composition/` package (with each integration's `compose.py`), whose layers a
contract of its own keeps in order; day1 never imports day2. A day1 feature
that is off is `Off` in the routes' context, never `None`: the composition
root says why, and the feature's routes answer 501 before they read the
request. A port whose system is absent is a null adapter where the absence is
only an answer (no OpenShift OAuth: `infrastructure/null.py`), and stays
`None` in `Adapters` where the use cases read differently without it
(placement, the Nodes tab, Inventory Management, a cluster's network). A new
external system gets `integrations/<system>/` with a port, an adapter and a
fake; a router never calls a client. Files and functions stay small
(ADR-0056).

## Reads

- **Each repo is read once per commit** (ADR-0035). `RepoSnapshots` checks a
  branch's head once per TTL (`DAY1_CACHE_TTL_SECONDS`, 30 s;
  `DAY2_CACHE_TTL_SECONDS`, 15 s; never over 60, ADR-0011), downloads GitLab's
  archive of that commit once and keeps it until the branch moves. A repo over
  64 MiB, or one GitLab will not archive, is read file by file at the same
  commit. History, MRs and other refs are read call by call and kept for the
  TTL.
- **A read's `last_commit_id` is the commit the repo was read at**, not the
  file's last change. It is a valid write guard; staleness is decided with
  `RepoReads.changed_since`, never by comparing ids.
- **Answered from cache while one fetch refreshes it** (ADR-0041). Past its
  TTL a value is still answered while one background fetch replaces it, never
  older than a minute; a write's invalidation removes it at once. A new
  replica warms its cache at start-up, and day2 keeps it warm while it is
  used: every 45 s, if a logged-in request arrived in the last 30 minutes, it
  reads again the team list, each repo's head and access, and the chart repos
  pages looked up (ADR-0041's 2026-12-11 amendment); idle, it calls nothing.
  A chart repo's project and versions may be answered up to 10 minutes old,
  a new chart version showing that late after a quiet spell.
- **The cache is per replica** (`TtlCache`, ADR-0011). Wingman's own writes
  clear what they change; day1's GitLab webhook (`POST /api/webhooks/gitlab`,
  `GITLAB_WEBHOOK_SECRET`) clears what a change made in GitLab touched.
- **The platform systems are read through short caches too**: server-scan's
  fleet rows and each KV cluster's collector's VMs for day1's TTL, a hub's
  HostedClusters and NodePools and the workflow run lists for 10 s, a hub's
  InfraEnvs for
  `MCE_INFRAENV_CACHE_SECONDS`; one read per replica however many pages are
  open.
- **A failed read is an error, never an empty answer** (ADR-0004): "GitLab
  failed" never shows as "nothing here". Where the time goes, and how to
  measure it: `docs/ops/performance.md`.

## Writes

- **Every change is a merge request** into the day1, specs or a team's
  project: one commit on a new branch from the default branch, authored by the
  person who asked. Branch, title, labels and description follow
  `wingman_core.domain.mr_conventions`, which is a contract (ADR-0007): branch
  `platform/<user>/<action>-<resource>-<UTC stamp>`, title
  `[Wingman/<repo>] <Verb> <type> <name>`.
- **An MR is `(project, iid)`** (`MergeRequestRef`, ADR-0007): day1's routes
  take `?repo=day1` or `?repo=specs`, day2's `(team, iid)`. Nothing takes a
  bare iid.
- **Writes are guarded** (ADR-0006). An update or delete carries the
  `last_commit_id` it was read at, and GitLab refuses it if the file changed
  since (`409 REVISION_CONFLICT`). A merge carries the `sha` the reviewer saw,
  and is refused if the branch moved.
- **Writes are never retried** (ADR-0006). One refused before it was sent is
  `503 GIT_UNAVAILABLE`; one sent and unanswered may have landed and is
  `504 AMBIGUOUS_WRITE`: re-read, do not resend. Workflow starts follow the
  same rule.
- **People and automation own different keys** of a cluster file (ADR-0012):
  `vlanId` and `dhcp_values` are the provision-cluster workflow's, `mcFiles`,
  `mcConfigMap` and `tuningConfigmap` the day1 CI's. With `DAY1_UPGRADES` the
  versions are upgrade-cluster's, and while Scale is on (by default, wherever
  the orchestrator is) an existing NodePool's replicas are update-nodepool's. Wingman never writes them, and
  expects their commits on its MR branches. Without
  `DAY1_MULTI_INFRAENV_NODEPOOLS` (parked, kept off: ADR-0064) an edit leaves
  a nodepool's `additionalInfraEnvNames` as it is, and no edit renames a
  NodePool by its InfraEnvs; no edit changes an existing Replace NodePool's
  `excludeAgentLabels`, which a create writes from
  `DAY1_EXCLUDED_AGENT_LABELS` (ADR-0065).
- **Not every change is Wingman's MR.** Some workflows commit to day1
  themselves (upgrade-cluster and update-nodepool to `main`); provision-cluster
  pushes a new file on its own branch and opens its own MR (every create);
  server-scan and segments-manager are never written.

## Three requests, end to end

### An edit becomes an MR, then running config

```mermaid
sequenceDiagram
  actor A as Admin
  actor R as Reviewer
  participant D as day1
  participant G as GitLab
  participant C as Argo CD
  A->>D: PATCH /api/day1/clusters/{name} (file, last_commit_id)
  D->>G: branch, one guarded commit, MR
  D-->>A: the MR
  Note over G: the day1 CI may add its own commits
  R->>D: POST /api/day1/approvals/{iid}/approve (sha)
  D->>G: approve, merge that sha
  C->>G: reads main
  Note over C: renders hostedclusters-setup, applies it on the MCE
```

1. The cluster page reads `GET /api/day1/clusters/{name}`: the file's text,
   its values and the `last_commit_id` it was read at.
2. The admin saves an edit. day1 refuses one that changes automation's keys
   (ADR-0012) or names a tuning profile the day1 repo does not have
   (ADR-0061), then hands the change to the `ClusterProvisioner`
   (`infrastructure/merge_requests.py`, ADR-0017): a branch, one commit guarded
   by `last_commit_id`, the MR. The answer is the MR; nothing has changed yet.
3. The day1 CI runs on the branch and may commit to it.
4. Another admin opens it on Approvals (`GET /api/day1/approvals/{iid}`, with
   its diff and `mr.sha`) and approves: day1 approves and merges exactly that
   sha.
5. Argo CD on the cluster's MCE sees the merged file, renders the chart with
   the layered values and applies the HostedCluster and NodePools; HyperShift
   does the rest. With `CLUSTER_STATUS_ENABLED`, the cluster page reads the
   result from the hub (`GET /api/day1/clusters/{name}/status`, or its stream).

A create is not Wingman's MR: `POST /api/day1/clusters` checks the new file
as the preview does and starts provision-cluster, which reserves the segment,
pushes the file with its `vlanId` and `dhcp_values` on
`provision-cluster/<file stem>` and opens the MR itself. Approvals lists that
MR, view only; it is reviewed and merged in GitLab (ADR-0042).

### A cluster's servers: the Nodes tab

An admin's cluster page shows each NodePool's nodes and the servers behind them.

1. The browser reads `GET /api/day1/clusters/{name}/nodes` (admins only; a
   viewer has no Nodes tab, ADR-0038).
2. day1 reads the cluster's Machines, AgentMachines and Agents from its MCE,
   and server-scan's fleet through `CachedServerInventory`: one entry per
   replica for day1's TTL, shared with placement and Inventory Management, so
   many open pages are one read.
3. On a miss, `HttpServerInventory` reads the whole fleet from server-scan in
   one call (its `servers/rows`) with the viewer token, sending back
   server-scan's ETag so an unchanged fleet costs a `304`.
4. Each node is joined to its server: health, hardware and a link to its page
   in server-scan's own UI (`SERVER_SCAN_UI_URL`).
5. With `SERVER_SCAN_URL` empty the nodes are listed without their servers;
   when server-scan fails the answer says why (`server_scan_error`), and the
   nodes stay.

### A workflow run: upgrade-cluster

1. An admin's Upgrade asks
   `GET /api/day1/clusters/{name}/upgrade-targets`: a short run of the
   workflow, up to a minute (nginx gives this path a longer timeout).
2. `POST /api/day1/clusters/{name}/upgrade` reaches `HttpUpgradeWorkflow`,
   which posts once to the orchestrator's
   `/workflows/cluster-upgrade/upgrade-cluster` with who asked. It answers
   `202` with the run's id, `upgrade-cluster-<file stem>`: ids are
   deterministic, so a run is found again by its cluster. A run already going
   is `409 UPGRADE_ALREADY_RUNNING`; a start sent and unanswered is
   `504 AMBIGUOUS_WRITE`, never resent.
3. The cluster page reads `GET /api/day1/clusters/{name}/upgrade-run` every
   10 s while the run is open; day1 reads the orchestrator's run by its id and
   shows its phase, what it waits for, its plan and log in the workflow's own
   words. Admins send its decisions (`POST .../upgrade-run/{decision}`); one the
   run refuses is `409 UPGRADE_DECISION_REFUSED`, in its words.
4. The workflow commits the new versions to day1 `main` and syncs the
   cluster's Argo CD Application itself; Wingman sees the commit on its next
   read of the repo.

Every workflow follows this shape: provision-cluster's run is
`provision-cluster-<file stem>` (ADR-0042), the uninstall and add-server runs
show on the Nodes tab and in Inventory Management, and Scale's on the Nodes tab
when it is on.

## Other networks

The operator runs one Wingman per air-gapped network; the only link between
them is a one-way monitoring bridge that scrapes a URL in one network into the
main network's Thanos querier, adding `network="<name>"` (ADR-0081, proposed,
off by default; the format is server-scan's and segments-manager's).

```mermaid
flowchart LR
  subgraph n2 [network2]
    w2[day1] -->|GET /export/metrics| bridge
  end
  bridge([metrics bridge]) --> thanos[(Thanos querier)]
  subgraph n1 [network1]
    thanos -->|"last_over_time, every 5 min"| w1[day1]
    w1 -->|"/api/day1/networks/{network}/clusters"| web1[web: the switch]
  end
```

- **Export**: day1 serves its cluster files, each cluster's drift and day2's
  add-ons answer, its flavors and policies as `wingman_export_*` gauges, packed
  deterministically (`domain/handoff/`), built from the reads the pages share.
- **Import**: day1 reads each network in `NETWORK_IMPORTS` through the
  `SeriesReader` port (`infrastructure/networks/readers.py`, Thanos, the page
  itself, or that page carried over in a ConfigMap; a fake in `fakes/network_series.py`) and keeps the newest good copy
  in memory (`application/network_imports.py`): a refused or failed import
  keeps the last one. Each copy becomes a read-only replica of the sender's
  repos (`SnapshotRepository`) read by this network's own use cases
  (`composition/networks.py`), whose writers refuse.
- **Reads**: `/api/day1/networks/{network}/…` answers what the local routes
  answer (`api/v1/network_mirror*.py`), a viewer's redacted the same way; no
  write route exists. The web shows one network at a time behind a top-bar
  switch (`?network=`), sends every read of another network there, refuses
  every write before it is sent, and says "not available" for anything else.

## Where to go next

- Running it locally, adding an endpoint, testing: [DEVELOPMENT.md](../DEVELOPMENT.md).
- Every route and setting: the root [README.md](../README.md).
- Deploying it: [deploy/helm/wingman/README.md](../deploy/helm/wingman/README.md);
  operating it: [docs/ops/](ops/).
- Every doc, by folder: [docs/README.md](README.md).
