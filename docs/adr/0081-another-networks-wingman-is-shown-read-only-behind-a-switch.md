# ADR-0081: Another network's Wingman is imported over the metrics bridge and shown read-only, one network at a time, behind a switch

Date: 2026-12-21
Status: Accepted (the user, 2026-12-21: "Ok go ahead and merge"); amended 2026-12-21 (the switch is a dropdown, for six networks) and 2026-12-22 (a carried file, the site prefix, live status with its reasons, the MCEs and seeds; see the end)

## Context

The operator runs several air-gapped networks (network1 is the main one,
network2, …), each with its own Wingman and its own GitLab. Nothing connects
them but a one-way monitoring **bridge**: an API request creates an object that
scrapes a `/metrics`-style URL in one network and delivers the series into the
main network's Thanos querier, adding `network="<name>"`. It carries text
series, about every 5 minutes, and nothing else, in no other direction.

server-scan (its ADR-0079) and segments-manager (its PR #6, with the chart in
redbull-platform PR #24) already carry their data over this bridge: an export
page of gauges in each network, an importer in the main one, a read-only copy
there. Their format rules are proven; Wingman copies them.

The user's decisions (2026-12-21):

1. Network1's Wingman is **read-only** towards network2.
2. **A switch, not a mixed view**: "unlike server-scan / segments-manager,
   there should not be an option to see both (duplicate add-ons / flavors …)".
   The whole Wingman shows either this network (normal, full) or one other
   network (read-only), never both at once.
3. **Later, not now**: a DataPower path, so the main Wingman can ask
   network2's Wingman to act (create clusters, move servers between MCEs) as an
   admin user; network2's Wingman stays the one that acts.

Wingman has no database: GitLab is its only store (ADR-0002), and nothing of
another network belongs in this network's GitLab.

## Decision

### 1. Export: `GET /export/metrics` on day1

Mounted only with `NETWORK_EXPORT_ENABLED`, at the root and outside the login
gate like `/metrics` (the bridge is a scraper); `NETWORK_EXPORT_TOKEN` adds a
bearer check when the bridge can send a header. The chart's nginx routes the
path to day1 while export is on, so the bridge's target is
`https://<host>/export/metrics`. Each scrape is built from day1's cached reads
(ADR-0011, ADR-0035): the cluster files, every cluster's drift (with day2's
answer, as day1 already reads it as its own admin session), the flavors, the
policies. An install exports only its own repos, never what it imported.

### 2. The format (`FORMAT = "1"`, prefix `wingman_export_`), every family a gauge

| Series | Labels | Value |
|---|---|---|
| `wingman_export_info` | `format`; `clusters`, `sites`, `cluster_documents`, `flavor_documents`, `policy_documents`, `file_documents` (series counts); `strip_prefix` (the sender's `DAY1_CLUSTER_NAME_STRIP_PREFIX`); `site_prefix` (its `NETWORK_SITE_PREFIX`, since 2026-12-22) | generation |
| `wingman_export_cluster` | `name`, `site`, `mce`, `kind` (tenant, kv, seed, …), `env`, `mastertag`, `owner_merkaz`, `owner_anaf`, `owner_mador`, `flavor`, `flavor_version`, `drift` (`in_sync`, `drifted`, `unknown`, `not_linked`), `nodepools`, `nodes` (summed replicas); since 2026-12-22 `status` (`ready`, `provisioning`, `error`, `unread`, `unknown`), `ocp_version`, `nodes_ready`; an empty one is left out | generation |
| `wingman_export_cluster_problem` | `name`, `site`, `mce`, `node_pool` (empty: the HostedCluster), `problem` (its type, reason and message, or `2 of 3 nodes ready`; at most 500 characters); for dashboards, no import reads it and no count holds it (2026-12-22) | generation |
| `wingman_export_cluster_document` | `name`, `site`, `mce`, `part`, `parts`, `data` | generation |
| `wingman_export_flavor_document` | `flavor`, `part`, `parts`, `data` | generation |
| `wingman_export_policy_document` | `policy`, `part`, `parts`, `data` | generation |
| `wingman_export_file_document` | `repo` (day1, specs), `path`, `part`, `parts`, `data` | generation |
| `wingman_export_site` | `site`, `mce` (empty for a site with none) | generation |

- **The generation** is the export's id, Unix milliseconds when it was built,
  and the value of every series, so a reader keeps exactly the newest scrape:
  a series whose labels changed since still carries its old generation and is
  dropped.
- **The counts travel in the info sample**, with the generation, so a reader
  never pairs a new generation with an old count (the bridge may deliver one
  scrape in several writes).
- **Labels avoid** what a scrape or the bridge sets: `job`, `instance`,
  `namespace`, `pod`, `cluster`, `network`. Numbers that change only with a
  file (NodePools, nodes) are labels; nothing that changes on every scrape is.
- **Packed documents**: `base64(gzip(json, mtime=0, sort_keys))`, split into
  `data` slices of at most 2000 characters (Cortex and Mimir refuse longer
  label values by default), `part` `0`..`parts-1`. Deterministic: an unchanged
  item is byte-identical scrape after scrape, so it stays the same series.
  - a **cluster document**: the file (`path`, `text`, its last change), its
    drift (exactly `GET /clusters/{name}/drift` as an admin reads it) and its
    installed add-ons (exactly day2's `GET /api/day2/clusters/{name}/addons`,
    or why day2 did not answer), and its live status (exactly `GET
    /clusters/{name}/status`, since 2026-12-22);
  - a **flavor document**: the spec file (its newest version and last change)
    and the text of every older version a cluster is on, by version;
  - a **policy document**: the `policies/` file, freezes included, and the
    policy's status as `GET /policies` gives it to an admin (who is over a
    limit or on a replacement's `from` is measured where the data is);
  - a **file document**: the supporting files the read pages need: the specs
    repo's shared `cluster-template.j2` and each MCE's `values.yaml` (its
    default `mastertag`); since 2026-12-22 its `version.yaml` too, and the
    name, with no text, of each file in its `hostedClusters/` that is no
    cluster.

### 3. Import: a loop in day1, the copy in memory

Every `NETWORK_IMPORT_INTERVAL_SECONDS` (300), per entry of `NETWORK_IMPORTS`
(segments-manager's keys: `network`, `url`, `mode` `thanos`|`direct`,
`token_file`, `ca_file`, `insecure_skip_tls_verify`, `network_label`,
`max_age_seconds`, `timeout_seconds`; an unknown key, a bad name, a duplicate
or `NETWORK_NAME` itself refuses the start), day1 reads the series through a
port (`SeriesReader`) with an httpx adapter and a fake (ADR-0001):

- `thanos`: one instant query per family,
  `max by (<family labels>) (last_over_time(wingman_export_<family>{<network_label>="<network>"}[<max_age>]))`,
  which drops the bridge's and Prometheus' labels and the HA twins and does
  not depend on the 5-minute lookback;
- `direct`: the other install's export page itself (tests, or a reachable
  network).

The checks are server-scan's; any refusal keeps the last good copy and records
why:

- **Arrived**: each family's series of the newest generation number what its
  `info` declares; else incomplete, and the next run retries.
- **Newest**: a generation older than the copy held is refused; one that has
  not moved for `max_age` by this network's clock is stuck (the generation is
  only ever compared with the sender's own earlier ones, so the clocks never
  have to agree).
- **Not empty over a copy**: an export with no clusters is refused while the
  copy held has any, so a sender pointed at an empty repo cannot erase it.
- **Readable**: a document whose parts disagree, or that does not unpack
  (base64, one gzip stream, at most 8 MiB, JSON), is **carried** (the copy
  held keeps that item) or, when there is none, skipped and logged; a cluster
  twice in one generation is carried.
- **A read error** (HTTP, TLS, timeout, a page that is not the text format or
  a query that is not a vector) records the error; the copy stays.

**Where the copy lives: in memory in day1.** Wingman has no database and
another network's state does not belong in this network's GitLab. Each day1
replica imports on its own; after a restart its first import fills it, and
until then the network answers "not imported yet" (`503
NETWORK_NOT_IMPORTED`). Each new copy becomes a read-only replica of the
sender's two repos: its files behind `RepoReads` (`SnapshotRepository`), read
by the same use cases this network's pages use (clusters, flavors, sites,
freezes), so an imported cluster is described by exactly the code that
describes a local one.

`GET /api/day1/networks` (everyone) says this install's `NETWORK_NAME` and each
import's status: ok, error (a viewer's without its details), last run, last
success, generation, `stale` past `NETWORK_IMPORT_STALE_AFTER_SECONDS` (1800,
or never imported), and the counts the caller may see. Metrics (ADR-0010):
`wingman_network_import_ok`, `_clusters`, `_last_success_timestamp_seconds`
(0 before the first success, so a network never imported alerts too) and
`_generated_timestamp_seconds`, each by `source_network` (a configured list,
so bounded), and the `WingmanNetworkImportStale` alert.

### 4. The read-only API of another network

Under `/api/day1/networks/{network}/...`, GET only, each route **answers
exactly what the local route answers** for the same data, so the web reuses
its components: `clusters`, `clusters/drift-summary`, `clusters/{name}`,
`clusters/{name}/drift`, `clusters/{name}/status` and `clusters/bulk-status`
(since 2026-12-22; a GET there), `clusters/{name}/current-yaml`,
`clusters/{name}/network` (the file's VLAN and segment; segments-manager is
this network's, never asked), `clusters/{name}/scale` (the file's NodePools and
sizes, for the read-only Nodepools tab; `scale-run` is always 404), `mces` (admins, since 2026-12-22), `specs`, `specs/{name}`, `specs/{name}/clusters`,
`specs/{name}/drift`, `policies`, `freezes`, and day2's shape for a cluster's
add-ons, `day2/clusters/{name}/addons`. What is this network's, not the
sender's, is left out of an answer: the GitLab link (`gitlab_url` empty),
segments-manager's links, the upgrade hint. A freeze's state is computed now,
by this network's clock, from network2's file.

- An unknown network is `404` naming it; a known one not imported yet is
  `503 NETWORK_NOT_IMPORTED`.
- **No write route exists for another network**, and the use cases over an
  imported copy are given writers that refuse.
- **Viewers** get exactly the local redaction (ADR-0068), from the imported
  tree: tenants only, no MCE, seed or KV name, through the same `seen` and
  `shown`; day2's add-ons answer loses the fields day2 marks admin-only.
- Imported data never reaches a local route, cache or use case: Inventory,
  placement, approvals, audit, search over this network and every write read
  this network's repos only.

### 5. The switch (web)

A **Network** switch in the top bar, shown once something is imported: a
dropdown showing the network on screen, listing this network and each
imported one, each imported one with a dot (calm when its copy is current,
amber when stale, failed or missing). *A dropdown since 2026-12-21, not one
button per network: the user expects six networks, which a row of buttons
would not fit.* It sets which network the whole app shows and
is carried in the URL (`?network=network2`), so links and reloads keep it; the
default, with no parameter, is this network. Everyone may switch; a viewer sees
what their role allows.

- **The mode**: while another network is shown, a calm indicator in the top
  bar, `network2 · read-only · synced 4 min ago`, in a warning tone when the
  import is stale or failed; the details are its hint.
- **Every read goes to the shown network**: the API client sends a GET on a
  mirrored route to `/api/day1/networks/{network}/…`; any other read answers
  as a disabled feature (`501`, "Not available for network2") without being
  sent, so a local answer can never be shown as network2's. Each network has
  its own query cache, and only this network's is kept in the browser.
- **Read-only**: every write is refused by the client before it is sent, and
  every write button is disabled with the hint "network2 is read-only here",
  through the change freeze's disabled-write mechanism (ADR-0079); Search's
  actions too, and Search finds the shown network's clusters and flavors.
- **Pages in v1**: the Overview's counts, the Clusters list, a cluster's page
  (Overview, Nodepools read-only: no Scale, no edit; YAML read-only, Drift,
  add-ons read-only), the Flavors list and a flavor's page, Policies (with
  network2's freezes). *Since 2026-12-22 also Infrastructure, Customer MCEs,
  and Seeds & KV Clusters.* Everything else (Approvals, Audit, Lints,
  Inventory, Configs, Quick Links, the create forms) leaves the sidebar, and
  its page says it is not available for network2.

### 6. Next stage, planned, not built: acting through DataPower

The main Wingman will ask network2's Wingman to act (create a cluster, move
servers between MCEs) through DataPower, as an admin user; network2's Wingman
stays the one that acts, through its own checks, merge requests and workflows.
The read side is ready for it: every imported item has a stable identity,
`(network, site, mce, name)`, and network2's answers are the shapes its own API
takes. The open question is whether DataPower is request/response (an answer,
an MR to link) or one-way (a request whose outcome only shows in the next
import).

## Alternatives rejected

- **A mixed view** (both networks' clusters, flavors and add-ons in one list,
  as server-scan and segments-manager do): the user's decision 2. Flavors and
  add-ons exist in both networks under the same names, and every write would
  have to say which network it means.
- **Storing the snapshots in GitLab** (this network's day1 repo, or a project
  of its own): a commit every 5 minutes per network, CI and webhooks on every
  one, and another network's files beside this network's, where an
  ApplicationSet or a script could take them for its own.
- **Querying Thanos on every request**: every page poll would run a query per
  family, the answer would change with each scrape, and network2 would vanish
  whenever Thanos or the bridge hiccups.
- **Only the routes' answers, no files**: the clusters and flavors would be
  described by network2's code, and a viewer's redaction would have to be
  redone on JSON; the files go through this network's own reads instead.
  Drift, day2's add-ons and the policies' status travel as answers because
  they are measured where the data is (day2, server-scan).
- **A CronJob, as the siblings have**: it needs somewhere to write; Wingman
  has nowhere but GitLab.

## Consequences

- The series are a contract between installs. A new label or family is
  ignored by an older importer; changing a label's meaning or removing one
  needs `FORMAT` bumped and both networks upgraded, importer first.
- Network1 sees a change in network2 about 5 to 10 minutes later. Only the
  current state is held; History, rollouts and approvals of network2 stay in
  network2.
- Each day1 replica holds its own copy (a few MB) and imports on its own; just
  after a restart one replica may answer "not imported yet" while another has
  it.
- Without a token the export is readable by anyone who reaches the host in
  that network: it holds the cluster files, flavors and policies, which the
  day1 repo holds. Set `NETWORK_EXPORT_TOKEN` as soon as the bridge sends a
  header.
- The bridge's own limits are unknown; a label or sample limit fails the whole
  scrape, and the import then says no info series arrived.

## Verification

In `apps/day1-service/tests/`: `unit/domain/test_handoff_codec.py`,
`test_handoff_decode.py` and `test_handoff_checks.py` (the packing's round
trip and determinism, the newest generation, the counts, the refusals and what
an unreadable item keeps); `unit/application/test_network_imports.py` (a read
error, an older, incomplete, empty or stuck export keeps the copy; an
unexpected error is recorded); `unit/infrastructure/test_network_readers.py`
(the Thanos query and the direct page against a local fake, tokens, CAs,
redirects); `api/test_network_export_api.py` (mounted only when asked, the
token, byte-identical documents across scrapes); `api/test_network_mirror_api.py`:
the app exports its own fixtures, imports them through the real endpoint, and
each mirrored route answers what the local route answers, but for this
network's links; and `api/test_viewer_reads_api.py`, which reads every
mirrored route as a viewer and finds no MCE, seed or KV name. The chart:
`tests/repo/test_chart_env_contract.py` (day1's env, accepted by its
settings), `deploy/helm/wingman/ci/network-handoff-values.yaml`, and the
alert's promtool case. The web: the switch's vitest and Playwright specs
(the switch, the indicator, disabled writes, a page not available, the URL
carrying the network). Not yet seen across the operator's real bridge.

## Amendment, 2026-12-22

Running it between real networks showed what was missing (the user).

### A carried file (`mode: file`)

Both modes needed a URL, so a network nothing can reach was imported through
a proxy Deployment and Service that served a file: glue to build again for
each of six networks, and in an air-gapped platform arguably the main case.
Now an import entry with `mode: file` reads the export page from disk
(`FileReader`, sharing `DirectReader`'s parser). The chart's `configMap` names
the ConfigMap it was carried into and mounts it where the other modes' token
and CA are, whole (a `subPath` would never update) and optional (day1 starts
before the first file). Any one key, plain or gzipped (a ConfigMap holds
1 MiB; unpacking is bounded); two files are refused.

Its **age is its own build time**, not when this network first saw it. The
bridge's rule ("the same generation for `max_age` is stuck") would call a file
carried daily stuck within the hour, and after a restart would call last
month's file new. A file older than `max_age` (a day unless set) is still
shown, and its import reports a failure that says to carry a newer one. This
is the one check that compares two networks' clocks; `max_age` is hours there,
their difference minutes. `GET /api/day1/networks` says each import's `mode`,
and the indicator dates a carried copy by its build (`exported 3 h ago`).

Rejected: a route that takes the file (a write route for another network's
data, and a copy lost at every restart), and reading the ConfigMap through the
Kubernetes API (a grant and a client, to do what a mount does).

### The names' site prefix

Networks with sites of the same name put a prefix before the site in their
names (`ocp4-prod-web-fsite1-a` under `sites/site1/`), so no two networks have
a cluster of one name. The sender's `NETWORK_SITE_PREFIX` travels in `info`
(`site_prefix`), and the copy's names are read by it: ADR-0014's 2026-12-22
amendment.

### Live status, with its reasons

The copy said nothing of how a cluster is doing: its Overview answered "not
available", the list "off". The user: "I want to see from the metrics the
cluster status with reasons, full details". An install that reads its MCEs
(`CLUSTER_STATUS_ENABLED`) now reads every cluster's live status for each
export and sends it two ways:

- **For the importing Wingman**, whole, in the cluster's document: what `GET
  /clusters/{name}/status` answers an admin there (the version, each
  HostedCluster problem with its reason and message, each NodePool's ready and
  wanted nodes, its problems and its update, or why the MCE could not be
  read). Mirrored as `clusters/{name}/status` and `clusters/bulk-status`, a
  GET there since another network has no other route; the web sends its bulk
  read there and says "as of 5 min ago" where a local one says "live". The
  cluster's Live Status card lists its NodePools, each with its ready and
  wanted nodes and why, since the copy has no nodes to open below. A viewer
  reads it redacted, as here. A network that sends none answers `501`.
- **For Grafana and alerts**, in plain labels: `status`, `ocp_version` and
  `nodes_ready` on `wingman_export_cluster`, and one
  `wingman_export_cluster_problem` series per reason.

`status` is the web's rule for its badge, but a cluster whose MCE could not be
read is `unread`, not `error`: an alert on `error` should mean the cluster.

A scrape has a few seconds (Prometheus gives up after 10) and an MCE that is
down takes as long to say so. Every status is read at once with the others
through the reads the pages share, and one not answered in 5 seconds is sent
as unread with that as its reason: a down MCE costs its own clusters' status,
never the export. A problem's text is part of a series, so a cluster in
trouble makes new series as its messages change; a healthy one does not.

Not sent: the nodes themselves (the Nodes list), a KV cluster's VMs, and
upgrade runs.

### The MCEs, seeds and KV clusters

The user: "also the MCEs, seeds, KV clusters: mirror this into network1". The
folders were already in the export (`wingman_export_site`); what their pages
read besides is now carried: each MCE's `version.yaml` (the hub's version) and
the names of the files in `hostedClusters/` that are no cluster. `GET
/api/day1/networks/{network}/mces` answers what `GET /api/day1/mces` does, for
admins as here. The importer still takes only paths it expects, so a file that
would name a cluster is dropped unless it came as a cluster.

In the web the Infrastructure workspace opens on its own home again: the
counts, what the policies want (Attention), where clusters run, Customer MCEs,
and Seeds & KV Clusters in their fill order with their live status. Create KV
cluster is held as every write is. A Customer MCE opens its hosted clusters,
since network2's Inventory is not here: servers belong to server-scan, which
already shows every network's (its ADR-0079). Configs, and a KV cluster's VMs,
stay out for the same reason: neither is in Wingman's export.
