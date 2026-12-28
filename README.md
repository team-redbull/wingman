# Wingman Platform

Wingman is an Internal Developer Platform (IDP) for managing OpenShift HostedControlPlane (HCP) clusters via GitOps. It provides a web UI for cluster provisioning, addon management, and approval workflows, with all changes committed to GitLab and applied via ArgoCD.

Every doc, by folder and by when to read it: **[docs/README.md](docs/README.md)**.

## Architecture Overview

The picture below is the GitOps core. The full one, with nginx, the platform
systems day1 talks to (MCE hubs, server-scan, segments-manager, the workflows
orchestrator), auth, the layers and three requests end to end, is
**[docs/architecture.md](docs/architecture.md)**.

```
┌───────────────────────────────────────────────────────┐
│  OpenShift Cluster                                    │
│                                                       │
│                      ┌───────┐                        │
│                      │  web  │                        │
│                      └───┬───┘                        │
│                          │                            │
│                    ┌─────┴─────┐                      │
│                    ▼           ▼                      │
│  ┌───────────┐   ┌───────┐   ┌───────┐               │
│  │ OpenShift │◀──│ day1  │◀─▶│ day2  │               │
│  │   OAuth   │   └───┬───┘   └───┬───┘               │
│  └───────────┘       │           │                   │
│                      └─────┬─────┘                   │
│                            │                         │
└────────────────────────────┼─────────────────────────┘
                             ▼
                       ┌──────────┐
                       │  GitLab  │
                       └────┬─────┘
                            ▲
                       ┌────┴─────┐
                       │  ArgoCD  │
                       └────┬─────┘
                            ▼
                     ┌─────────────┐
                     │ MCE Clusters│
                     └─────────────┘
```

### Components

| Component | Description | Tech Stack |
|-----------|-------------|------------|
| **web** | Frontend UI | Next.js 16, React 19, Tailwind CSS 4, TanStack Query |
| **day1-service** | Hosted clusters, specs, approvals, audit, login | Python 3.13, FastAPI, wingman-core (httpx), Jinja2 |
| **day2-service** | Charts on clusters through the gitops-day2 team repos | Python 3.13, FastAPI, wingman-core (httpx) |
| **wingman-core** | The shared core: the GitLab port and adapters, errors, auth, metrics, settings | Python 3.13, httpx, Pydantic |

### GitOps Flow

1. User makes change via UI (create cluster, install addon, etc.)
2. Backend creates a GitLab Merge Request with the changes (for a create, the `provision-cluster` workflow opens it)
3. Another user reviews and approves the MR via UI
4. ArgoCD syncs the merged changes to the cluster

## Project Structure

```
wingman/
├── apps/
│   ├── web/                       # Next.js frontend (apps/web/README.md)
│   │   ├── app/                   # App Router: login/, and the signed-in pages in (app)/:
│   │   │                          #   the Overview (page.tsx, at /), clusters, specs, addons,
│   │   │                          #   lints, inventory, quick-links, approvals, audit, docs,
│   │   │                          #   settings
│   │   ├── components/            # ui, common, layout, and one folder per area: overview,
│   │   │                          #   clusters, specs, addons, machine-configs, tuning,
│   │   │                          #   image-mirrors, infrastructure, inventory, quick-links
│   │   ├── hooks/ lib/ stores/    # query hooks, the API client and helpers, the auth store
│   │   ├── types/                 # day1/, day2/, one file per area, problem.ts (index.ts re-exports them)
│   │   └── e2e/                   # Playwright: the mocked and live projects
│   │
│   ├── day1-service/              # Hosted clusters, specs, approvals, audit, login (port 8001)
│   │   ├── src/wingman_day1/
│   │   │   ├── domain/            # Pure rules: names, paths, the template, cluster files
│   │   │   ├── application/       # Use cases, over ports only
│   │   │   ├── infrastructure/    # Adapters: the GitLab-backed repositories, OpenShift OAuth,
│   │   │   │                      #   one sub-package per system (workflows/, hub/, day2/), fakes/
│   │   │   ├── api/               # deps.py, errors.py, v1/ (the FastAPI routers)
│   │   │   ├── ports/             # day1's own ports
│   │   │   ├── integrations/      # One package per external system, the same layers inside:
│   │   │   │                      #   server_scan/ and segments_manager/, each with domain/,
│   │   │   │                      #   ports.py, application/, infrastructure/, api/, compose.py
│   │   │   ├── settings.py        # Every variable day1 reads
│   │   │   ├── composition/       # The composition root: create_app, build_context,
│   │   │   │                      #   build_adapters, a module per system or feature
│   │   │   │                      #   (and each integration's compose.py)
│   │   │   └── main.py            # The app entry: uvicorn wingman_day1.main:app
│   │   └── tests/                 # unit/, api/, and integrations/<system>/
│   │
│   └── day2-service/              # Charts on destinations (port 8002): the same layout,
│       └── src/wingman_day2/      #   with api/v1/dependencies.py and the render_chain oracle in tests/oracle/
│
├── packages/
│   └── wingman-core/              # The shared core (ADR-0001)
│       └── src/wingman_core/      # domain, ports, application, infrastructure, observability, web
│
├── deploy/
│   ├── helm/wingman/              # Helm chart (deploy/helm/wingman/README.md)
│   │   ├── templates/             # Kubernetes manifests
│   │   ├── values.yaml            # Production defaults
│   │   ├── values.schema.json     # Every value's schema; unknown keys are refused (ADR-0059)
│   │   └── values.minikube.yaml   # Local development overrides
│   └── python/                    # Hash-pinned requirement exports the images install from
├── dev/gitlab-fixtures/           # Production-shaped repo trees: the fake backend's and the local GitLab's seed
├── dev/fleet-fixtures/            # The fake MCE, server-scan, orchestrator and segments-manager (DAY1_FAKE_FLEET)
├── docs/                          # docs/README.md indexes them: architecture.md, adr/, ecosystem/,
│                                  #   ops/, upgrade/, ideas/, notes/
├── tests/repo/                    # Repository contracts: chart env, docs, CI scripts, observability
│
└── scripts/                       # Development & build scripts
    ├── gate.sh                    # Everything CI runs, in CI's order
    ├── minikube-dev-setup.sh      # Local GitLab + minikube setup
    ├── build-images.sh            # Image builds into minikube
    └── dev/                       # Local GitLab: gitlab-up.sh, seed_gitlab.py, day1_live_e2e.py
```

## Features

| Feature | Description |
|---------|-------------|
| **Two workspaces** | An admin's top bar switches between **Customers**, the tenants' side (Dashboard, Clusters, Flavors, Addons, Approvals, Audit, Lints; all a viewer has, with no switch), and **Infrastructure**, what serves them (its Overview, Customer MCEs, Seeds & KV Clusters, Inventory Management, Policies, Configs, Quick Links, and links to segments-manager's and server-scan's own UIs); Documentation and Settings are in both. **Settings → Start page** picks where a login lands, and where a tab opened at Wingman's address goes on to, once: the Dashboard unless chosen, an Infrastructure page for an admin who picks one; a deep link still wins; kept in this browser (ADR-0067's 2026-12-24 amendment). A cluster's page belongs to its kind: a KV cluster's is Infrastructure's. A viewer never knows of a seed, a KV cluster or an MCE: day1 and day2 refuse or leave them out (ADR-0067), and no answer a viewer reads names an MCE, a path through one or an infrastructure file; a tenant's cluster shows its site, never its MCE (ADR-0068). |
| **Overview** | Each workspace's home. Customers' (`/`): the tenants' clusters, ready, pending approvals and drifted counts, Cluster Health and the newest approvals, then **OpenShift Versions** (the tenants' clusters per mastertag, newest first, and with `DAY1_UPGRADES` how many have an upgrade available or running, each opening the clusters list with that filter). Infrastructure's (`/infrastructure`, admins): the Customer MCEs and their sites, the seeds and their zones, the KV clusters and the free servers, then **Attention** (what wants an admin, each linking where it is fixed: the configs nothing uses, the clusters and MCEs over a limit, the replacements done or overdue; ADR-0077), then **Where Clusters Run** (the tenants' clusters per site and Customer MCE) and **Free Servers** (each MCE's free Agents by InfraEnv pool, Inventory Management's counts, each MCE opening its own servers there). Each card reads its own source and loads, fails and empties on its own; a source that is off here says so in one muted line. New Cluster, New Flavor (admins) and Browse Flavors sit beside the Customers title. |
| **Seeds and KV clusters** | A seed (`ocp4-<lc>-seed-<site>-<zone>-<id>`, the deployed workflows' `ocp4-seed-<site>-<zone>`, or `ocp4-<lc>-mce-seed-<site>-<id>`, flagged and without a zone) is an MCE-level folder that hosts one zone's KV clusters, each a hosted-cluster file in it. Day1 knows each folder's and file's kind and carries it (`kind`, `zone`); **Customer MCEs** (`/mces`) and **Seeds & KV Clusters** (`/seeds`) list them by site, for admins; a Customer MCE's row opens its servers in Inventory Management, its cluster count its hosted clusters on the clusters list, which filters by MCE (`/clusters?site=<site>&mce=<name>`, ADR-0018's 2026-11-27 amendment), and **Create MCE** is a preview of how one will be made on the platform's design (the name, a master VM per seed zone, the steps), its Create disabled with the reason: it writes nothing (ADR-0018's 2026-11-24 amendment). A KV cluster is managed like any hosted cluster; its Delete asks for its name and says the tenants' VMs go with it; placement never offers a seed (ADR-0067). Below its own nodes, a KV cluster's Nodepools tab lists the VMs it runs for the tenants, from its own server-scan collector: a summary line, then each Customer MCE's tenant clusters (each a link when Wingman has its file) and the VMs available in its inventory, then the VMs not installed yet, each VM with its size (`kv32 · 32 vCPU · 240 GiB`), health, flags and a link to server-scan, and the KV node it runs on (server-scan's list carries it since server-scan 7.9.0); it needs server-scan only, not live status (ADR-0074). |
| **Create a KV cluster** | On each seed's card (admins): no form, Wingman fills the whole file — from the seed the lowest free `ocp4-<lc>-kv-<site>-<zone>-<id>`, its zone (or one of its bare-metal InfraEnvs' zones), its offered default version and the zone's `<flavor>-mtl-<zone>` pools; one NodePool with 3 workers by default (at most 40) and `nodeLabels` the zone; since 3.90.0 everything the KV clusters' flavor declares (`DAY1_KV_FLAVOR`, `kv`, its newest version: its nodepool's configs, labels, tuning, scale-down policy and name, its node type pre-filling the zone's pool, its add-ons), with its `specName`/`specVersion` header, so the new cluster follows the flavor as the imported ones do and its add-ons are installed after the merge from its Drift tab; and the rest (the owner) from the newest KV cluster on the seed, else the site, else any. With no flavor of that name, the newest KV cluster gives the owner, configs and tuning, as before, and the dialog says so ("No flavor named kv"); a flavor that cannot be read stops the create. The dialog shows where each part comes from (the flavor, linked; the seed; the model) and starts provision-cluster with the seed as its MCE, showing the run and what follows the merge (the flavor's add-ons, the `vm-lifecycle-worker` add-on, bin-packing). Each seed lists its KV clusters in create-vm's fill order, oldest first by id letter, each Full, Filling or Next with its workers against 40; one whose NodePools miss its zone is flagged and never in the order; a zone with no Next is warned, with Create at the standby size. Wingman never creates one by itself (ADR-0069). |
| **Two-phase spec/cluster form** | Specs (flavors) set the nodepools a cluster starts with, presets and locked values; clusters fill the rest. The create form shows a locked value read-only, prefills presets, starts each nodepool (and one added at create) with the team's machine-config defaults, picks configs and hardware types from `mc-files/` (the generic network template `nm-conf-template.bu`, written as plain `nm-conf`, first and the default when the repo has it), and shows day1's problems at their fields (ADR-0026 to ADR-0029). Each nodepool also picks **tuning profiles** (`Tuned`, `PerformanceProfile`) from `tuning/` in the day1 repo, at most one PerformanceProfile per nodepool, lockable for every nodepool as `nodepools[*].tuning_config`; Wingman writes only the names (`tuningConfig`) and the day1 CI injects the manifests (`tuningConfigmap`); without `tuning/` the picker is empty (ADR-0061). |
| **Marketplace addon picker** | Browse and select Day2 addons from a marketplace UI on the spec creation/edit pages. Configure which fields are overrideable per cluster. |
| **YAML fields everywhere** | Dynamic form fields accept plain YAML — no JSON syntax required. Scalars (`high-perf-tuned`), maps, and lists all work naturally. |
| **Sites and MCEs from GitLab folders** | Site and MCE dropdowns list the day1 repo's folders. Wingman writes neither (ADR-0018). |
| **Create MCE and Add nodes** | Off by default (`DAY1_CREATE_MCES`, `DAY1_ADD_MCE_NODES`; ADR-0082). Customer MCEs' **Create MCE** starts the platform's `create-upi-cluster` workflow, which builds the MCE on vSphere and opens the merge request that adds its folder; a person merges it in GitLab. Its `values.yaml` starts as another MCE's of the site under the new name, edited as a form or as YAML. **Add nodes**, on an MCE's or a seed's page, starts `add-server-to-upi`, a run per server: up to 20 free servers, chosen by name or picked by server type and zone, join that cluster itself, on the install disk the admin types. Both show their runs with who asked. |
| **An MCE's page** | A Customer MCE's row and a seed's name open its page (`/mces/<name>`, `/seeds/<name>`; ADR-0082): its own nodes with their role, state and pods (from the MCE with live status on, else its physical workers from server-scan, else unknown with why), the servers joining it, the clusters it hosts and its configuration, read-only. |
| **OCP versions per MCE** | The OpenShift version dropdown offers the day1 repo's upgrade ladder (`upgrade/ladder.yaml`) in the minors the chosen MCE can host (`upgrade/mces/<mce>.yaml`); an MCE without its file offers none, and create refuses a version the MCE can't host. |
| **Open folder in GitLab** | Each installed chart's ⋮ menu links to its folder in the team repo. |
| **In-app documentation** | `/docs` route with full platform guide, concept explanations, worked examples, and troubleshooting. |
| **Aggregated approvals** | Approvals page aggregates open MRs from the day1, specs and every Day2 team repo in one view. The `provision-cluster` workflow's day1 MRs are listed too, with a badge, and open in GitLab, where they are reviewed and merged (ADR-0042's amendment). |
| **Reserved template inputs** | `cluster_name`, `site`, `mce` and `openshift_release_version` are set by the create form itself — they are not part of the dynamic variable form and always override spec presets in Jinja2 rendering. |
| **Cluster nodes by NodePool** | The cluster page's **Nodepools** tab (since 3.85.0, ADR-0078: it replaces the Nodes and YAML tabs) shows, for an admin, each NodePool's nodes from the cluster's MCE, a logical nodepool's from each zone (its chevron), an older cluster's NodePools as cards below (a viewer has the tab without nodes and never reads them; ADR-0038's 2026-11-23 amendment): what is there, what a short pool is missing and why (no free Agent, and why each matching one is not free), and which node an update is working on, traced Machine → AgentMachine → Agent → server. server-scan adds each server's health and link, and the servers it places in the cluster that no Machine leads to. An admin can start the platform's `uninstall-server-from-hc` workflow on one node and follow its run; the workflow owns the procedure and its checks (ADR-0038). Needs `CLUSTER_STATUS_ENABLED`; `SERVER_SCAN_URL` and `WORKFLOWS_API_URL` add the rest. |
| **A cluster's network from Git** | The cluster page's **HostedCluster & network** card shows the VLAN and the /24 segment from the cluster file, which the provision-cluster workflow writes when it pushes the new file (Git is the source of truth). With `SEGMENTS_MANAGER_URL`, segments-manager adds the segment's EPG and is checked against the file: a VLAN, cluster or status that disagrees is a warning, and segments-manager down never hides the file's values (ADR-0039). Nothing is written to segments-manager. |
| **Node types and zones** | The customer's words (ADR-0072): an InfraEnv is a **node type** in one **zone** (`r760-mtl-az1` is `r760-mtl` in `az1`; the zone is the InfraEnv's `topology.kubernetes.io/zone` label, else its name's; a node type always keeps its zone rows, and where the MCE also has its unzoned InfraEnv (`c300-mtl`, for servers that can't be zoned) that is one more row above them, "no zone", a NodePool on it with no zone label only when it gets nodes; no NodePool goes on an unzoned KubeVirt InfraEnv (`c300-kv32`), which create-vm refuses; a name off the naming convention is its own node type), and the Customers workspace says so everywhere it names a nodepool's servers; the Infrastructure workspace keeps InfraEnv. When a spec template contains an `infra_env` variable, the cluster creation form fetches the InfraEnvs from the selected MCE and presents them as a **Node type** dropdown (`GET /mces/{mce}/node-types`). A nodepool of a node type in several zones is a **logical nodepool**: one NodePool per zone, every one with the nodepool's configuration, named `<InfraEnv>[-<suffix>]`, each zone's nodes set on the form with a stepper (0 allowed: a zone at 0 writes no NodePool, ADR-0075; the cluster needs one node in all), beside the zone's **available servers** (the free Agents in its InfraEnv on the MCE, herzi's buffer; never one herzi labelled used, `redbull.io/claimed`) and a dot saying whether they cover the zone's nodes (green: yes; red: no; grey: not read; ADR-0072's 2026-12-04 amendment), a footer counting server-scan's servers of the node type at the site (`GET /node-types/servers`, from server names `ocp-<flavor>-<size>-<site>-<serial>`), and the NodePools themselves behind **The NodePools Wingman writes** (since 3.75.0; a flavor sets no replicas, so no ratio or lock holds a zone); the request carries `node_type` and `zones` and day1 spreads them before the render, so the cluster file gets no new key. A flavor presets a node type, never zones. Drift, sync and import read the file's NodePools by the flavor's logical nodepool names (ADR-0075), else those of one node type and suffix as the flavor's nodepool there; the Node pools card and Edit cluster show them grouped. Every NodePool Wingman writes for a convention InfraEnv labels its Nodes with its zone (`nodeLabels.topology.kubernetes.io/zone`, as the naming convention and the upgrade workflow's zoned order need): Wingman's, never a flavor's drift. An existing NodePool's zone label is never added, changed or removed (a sync leaves one without it as it is, and the Drift tab says its Nodes carry none); zone-labelled Nodes come from a new NodePool, which Edit cluster refuses without its zone label and offers to write (**Add its zone label**). day1 keeps each hub's list for `MCE_INFRAENV_CACHE_SECONDS` (10 minutes). Without live status, or with the hub unreadable (since 3.73.0, ADR-0072's 2026-12-02 amendment), day1 answers from the day1 repo: the node types the MCE's cluster files name, each spread over the site's zones (`DAY1_DEFAULT_ZONES`, `az1,az2,az3` by default, plus any zone its seeds, KV clusters and InfraEnv names show), each zone on `<node type>-<zone>` and not `confirmed`; the picker then also takes a typed node type (`c200-mtl` spreads over the zones, a name off the convention is one NodePool), marks each zone "not checked on the MCE", and the review lists those InfraEnvs as a warning. The flavor editor's node type is a picker of the fleet's node types: the MCEs' (`GET /node-types`) and server-scan's (`GET /node-types/servers`), each with its sites and server counts; a node type of the convention not in the list may be typed (3.75.0). With `DAY1_ZONE_LABEL_SPLIT` (off by default, ADR-0073) and live status, a node type off the convention (an InfraEnv named per hardware type, `hp-gen11-site1-64c`) is split by its Agents' `topology.kubernetes.io/zone` labels: one NodePool per zone on that InfraEnv, selecting its zone's Agents (`matchAgentLabels`, hostedclusters-setup patch 0003), labelling its Nodes with the zone, named `<InfraEnv>-<zone>[-<suffix>]`, each zone's row showing its Agents (free, bound; a used one is neither); herzi blocks the pool of such a NodePool until it accepts the zone label ([3.73-to-3.74.md](docs/upgrade/3.73-to-3.74.md)). |
| **A suggested cluster name** | Creating from a flavor, the form fills in `ocp4-<env>-<flavor>-<site>-<letter>`: the MCE's env and the first letter no cluster or open `provision-cluster` merge request has. The name stays editable. A new cluster's sequence is one letter, `a` to `z`, never a number (ADR-0040). |
| **A flavor sets no replicas** | Since 3.75.0 a flavor says what a cluster is (node type, configs, node labels, tuning, scale-down policy, add-ons), never how big: each cluster sets its replicas per zone at create, and Scale changes them over its life. A flavor file that still has a preset, a locked or a ratio's replicas (`nodepool_ratio`, ADR-0040 before 3.75.0) loads and saves, but they are never enforced, never drift and never synced: an old preset only starts each zone at create, and the flavor editor drops them on the next save (ADR-0040's 2026-12-03 amendment). |
| **An edit keeps its flavor's locks** | Since 3.81.0 (ADR-0075, point 2; ADR-0026's 2026-12-17 amendment), Edit cluster and the edit of a pending merge request refuse a change to a value the cluster's flavor locks, at the version its header names: one problem per lock, naming the file key, the NodePool and the flavor's value, with the way out ("change the flavor instead: a new version reaches this cluster through its own merge request"). It is drift's own comparison, run on the file before and after the edit: a lock already drifted (a change made outside Wingman) blocks no unrelated edit, a lock holds on each NodePool by its name, so a NodePool the edit adds must hold it, removing a flavor's nodepool is not refused, and replicas are never a lock. The header's `# specName` and `# specVersion` stay as they are. A cluster with no flavor, no version or a deleted flavor is not checked; one whose version the specs repo's history lacks is refused until Sync to flavor records the newest, and a GitLab error reading the flavor is GitLab's 503. While the file is edited, the page names the flavor and its version. A flavor's sync and rollout are not checked: they move a cluster toward its flavor. |
| **A flavor's logical nodepools** | A flavor's nodepool is a **logical nodepool** (ADR-0075): a **Name** (required, unique in the flavor), one configuration (node labels, configs, tuning, scale-down policy) and the node types the customer picks for it; its node type is only a pre-fill. Its NodePools are `<InfraEnv>-<name>` on every node type and zone (`c200-mtl-az1-primary`, `c203-mtl-az1-primary`), each with that configuration and its zone's label, and drift, sync, import and a rollout find them by that name, across node types. On the create form and in Edit cluster (its **Nodepools** view, a card per logical nodepool beside the **YAML** view of the same text) the customer adds node types to a logical nodepool, a listed one or, where the MCE's hub did not list them, one typed by name (`c200-kv2`), and sets each zone's nodes (in Edit cluster only a zone with no NodePool yet: an existing NodePool's replicas are read-only there: **Scale** sizes it, on the Nodepools tab outside Edit, ADR-0062 decision 5; since 3.84.1), and never adds a logical nodepool (day1 refuses one, at create and in any edit, the edit of a pending merge request included). **No empty NodePool**: a zone at 0 writes none, at create and in Edit cluster (raising it later adds it); a logical nodepool at 0 everywhere has none and is no drift; a sync never adds or removes one, so a NodePool scaled to 0 stays. **Wingman deletes only an empty NodePool**: Edit cluster offers **Delete NodePool** for one at 0 replicas with no node on the hub (live status on), and day1 refuses any edit that removes a NodePool the file gives replicas. A flavor saved before names loads with a warning per unnamed nodepool and works as before until a save names them ([upgrade row 3.83.0](docs/upgrade/README.md)). |
| **Image mirrors in a flavor** | A flavor may give the cluster's own image mirrors (`image_content_sources`: each source and its mirrors) and drop the MCE's default mirrors (`disable_idms_merge`), each a preset or locked; the shared template writes `imageContentSources` and `disableIdmsMerge: true` only when given, so a flavor without them creates the same file as before. Drift and a flavor's per-cluster MRs compare and write them as the chart merges them. A flavor with mirrors is refused while the specs project's template does not read them (`docs/upgrade/3.44-to-3.45.md`), and so is dropping the MCE's mirrors with none of the cluster's own (ADR-0063). |
| **Wingman picks the MCE** | The create form asks for the site, prod or prep and the OpenShift version (the owner and the flavor's nodepools refine it), never for the MCE, and Wingman picks it: of the MCEs at the site whose name says the env, those that host the version, have at least `PLACEMENT_MIN_FREE_PODS` free pods on their workers (allocatable pods less pods in use; masters, infra and tainted nodes left out), have every InfraEnv the nodepools name (a new cluster's nodes are servers herzi installs; the MCE's free Agents are its available servers, shown and never counted against the nodes: ADR-0050's 2026-12-04 amendment) and can be read, the one with the fewest clusters of this owner, then the fewest clusters, then the most usable available servers in server-scan. The form shows every candidate's numbers in one row each, the pick's row marked, with each row's reasons and why the pick won in tooltips; an admin may choose another MCE that passes every check, with a reason, and the `mce_placement_chosen` log line records it all (ADR-0050). With live status off it decides on the day1 repo and server-scan, and the free pods and InfraEnvs are "not checked", shown as such. |
| **Add-ons: catalog, defaults and overrides** | The **Addons** page lists each team's add-ons (its catalog, `operators/<chart>/` in the team repo) and their fleet defaults. A team admin creates an add-on and edits it there (Edit add-on: its deploy config, its Sig values, `operators/<chart>/values.yaml`, and its OCP-version pins, in one merge request; values go chart values → Sig values → cluster values); an add-on's page (`/addons/<team>/<add-on>`) has its deploy config and values, its OCP-version pins, and per fleet scope (hosted clusters, MCEs, the hub, UPI) whether it is a default there and that default's values. Each env (`values-<env>.yaml`) and each MCE, hosted cluster or UPI cluster (`values-<name>.yaml`) can get values of its own, and an add-on wanted on some MCEs only is deployed on those MCEs, one install merge request each. Which add-ons a hosted cluster has of its own comes from its flavor and the create form. Every change is previewed and confirmed against that preview (ADR-0053). One cluster's add-ons stay on that cluster's page. |
| **A flavor's add-ons stay** | An add-on a hosted cluster's flavor lists (matched by `team/name`, at the flavor version the cluster is on) is not removed from that cluster (ADR-0075, point 9): day2 asks day1 what the flavor lists and refuses the removal, naming the flavor ("the add-on redbull/cluster-roles comes from its flavor gold v3; remove it from the flavor instead"), and the cluster's charts page shows its **Remove from this cluster** disabled with that reason. The values the flavor sets on it stay a starting point the customer may change, and every other add-on is the customer's to install and remove. When day1 cannot tell (it does not answer, or cannot read that flavor version), the removal is refused too. A fleet default was never removed per cluster (ADR-0016's 2026-12-17 amendment). |
| **OCP-version pins** | An add-on's page edits its pins, `operators/<chart>/ocp-versions/<version>/` in the team repo: the chart revision (`targetRevision`, a branch of the chart repo) and values every destination at exactly that OpenShift version gets. The version is the full one a cluster's `mastertag` gives (`4.16.27`; `4.16` is refused), offered from the versions the add-on's destinations run, so a pin can be added before day1 moves a cluster to a new version. **New add-on** can set pins in its create merge request, and **Edit add-on** adds, changes and removes them in its one merge request with the rest of the edit (its **OCP versions** section). On the page, add, edit and remove are each one previewed and confirmed merge request (admins, for a team that gave Wingman write access), and each says when a fleet default's own `targetRevision` overrides every pin (ADR-0043's 2026-11-25 and 2026-12-04 amendments). |
| **Create through the provision-cluster workflow** | Every create (since 3.56.0; `WORKFLOWS_API_URL` is required) renders and checks the file and then starts the platform's `provision-cluster` workflow, which reserves the segment, writes `vlanId` and `dhcp_values` into the file, opens the merge request and waits for it; the page shows the run's phase, its merge request and its error (ADR-0042). Wingman opens no create merge request of its own; modify, delete, sync and import still open Wingman's merge requests. The workflow's open merge request (branch `provision-cluster/<stem>`) holds its cluster's name, refuses a second create of it and counts on its MCE for placement (ADR-0042's amendment). |
| **Segments Manager and Server Scan, apart** | The team keeps segments-manager and server-scan apart from Wingman: the Infrastructure workspace's sidebar links to each one's own UI in a new tab (ADR-0067; the top bar until then) (from `GET /api/day1/platforms`; `SEGMENTS_MANAGER_UI_URL` and `SERVER_SCAN_UI_URL`, else their APIs' URLs), and a viewer sees neither link. Wingman still reads both where its own pages need them: the cluster's EPG (ADR-0039), the Nodepools tab's nodes, placement and Inventory Management (server-scan). Wingman's own Segments and Server Scan areas, off by default in 3.52.0, were removed in 3.52.1 (ADR-0066). |
| **Upgrade through the upgrade-cluster workflow** | With `DAY1_UPGRADES=true` (off by default), an admin's **Upgrade** on the cluster page's Mastertag row starts the platform's `upgrade-cluster` workflow toward a target the workflow offers; it plans and checks, then waits for approval with nothing committed. The cluster page shows the run (its phase, what it waits for, the plan, the log) and admins press its decisions; the workflow commits the versions to day1 `main` itself, and while it is on an edit may not change `mastertag` or a `workertag` (ADR-0055). In the clusters list each row shows its upgrade under its mastertag: **Upgrading** with the run's phase (what it waits for in a tooltip), or **Upgrade available → <version>** when its MCE offers a newer OpenShift (a suggestion; the workflow plans the path), with an admin's **Upgrade** opening the same dialog from the row; an **Upgrades** filter (kept in the URL) shows only those. A finished run's panel can be dismissed. Off, an admin sees Upgrade greyed out with why. |
| **Scale NodePools through the update-nodepool workflow** | On by default since 3.53.0 wherever Wingman has the orchestrator (`DAY1_SCALE_NODEPOOLS`, true by default; without `WORKFLOWS_API_URL` there is no Scale, and `false` turns it off), an admin's **Scale** on the cluster page's Nodepools tab (a zone's − / +, since 3.85.0, ADR-0078) starts the platform's `update-nodepool` workflow for one NodePool (its exact replicas; since 2026-11-18 a run sets one NodePool, no hardware kind total); the workflow commits the replicas to day1 `main` and syncs the cluster's Argo CD Application itself, and on a scale-down the confirmation asks which servers leave, one choice: the NodePool's own `redbull.io/scale-down-policy` (the default; else CAPI at random), another policy for this run only (`scale_down_policy`: `fewest-pods`, `least-requested`, `least-utilized`), or exactly the servers that leave, picked from the NodePool's nodes on the MCE (they stay in the MCE's inventory). The Nodepools tab shows the run in place, on the card of the NodePool it scales while the other zones wait (its phase and its child's, the NodePool before and after, which way its servers were chosen and which, what it ignored, the error in its words; a run recorded by kind still shows) and works without live status. While it is on, NodePool replicas change only that way: an edit that changes an existing NodePool's replicas is refused (ADR-0062). A flavor locks no NodePool's replicas since 3.75.0, so every one scales, and a sync or rollout never sets replicas (ADR-0062's 2026-12-03 amendment). A NodePool's own scale-down policy reaches it only with the hostedclusters-setup chart patch 0001 (`docs/upgrade/patches/hostedclusters-setup/`); Scale itself needs no chart change (`docs/upgrade/3.52-to-3.53.md`). |
| **A nodepool that draws from several InfraEnvs** | With `DAY1_MULTI_INFRAENV_NODEPOOLS=true` (off by default), a nodepool on the create form, in the flavor editor and in Edit cluster may also draw Agents from other InfraEnvs (**Also draws from**). Its own InfraEnv stays `infraEnvName` and names the NodePool; the others are `additionalInfraEnvNames`, written only when there are some, which the hostedclusters-setup chart would render as one `In` selector. **Parked since 2026-11-23**: the team runs no such NodePool for now, so neither the chart nor the specs template carries the key; leave the setting off. An edit that would rename a NodePool, or change a Replace NodePool's InfraEnvs, is refused; a specs-project template that does not write the input is refused at flavor save and at create; placement asks that the MCE has every one of its InfraEnvs and shows their spares. Off, Wingman never writes the key and keeps it in a file that has it (ADR-0064). |
| **NodePool names** | A new NodePool is named after the InfraEnv it draws from: `<InfraEnv>`, or `<InfraEnv>-<suffix>` so that several may draw from one InfraEnv (one zone), with no cluster prefix since each cluster's NodePools sit in its own `hcp-<clusterName>`. Wingman writes it as the nodepool's `name` on every create, a KV cluster's included; the create form's **Name suffix** sits beside the InfraEnv with the whole name previewed, a flavor names each nodepool (its logical nodepool's name, which the create then keeps, ADR-0075), and Edit cluster's Nodepools view shows each zone's NodePool name in its tooltip (an existing one kept), names a NodePool it adds itself, and offers **Name it** for one added by hand in YAML. A suffix is lowercase letters, digits and `-`, a name at most 63 characters (it labels each of the NodePool's Nodes) and the cluster's only one. Existing NodePools keep their names, the chart's derived `<clusterName>-<infraEnvName>` or a written one, shown read-only: renaming one would replace every node, and an edit removes a NodePool only once it is at 0 (ADR-0075). Drift, Scale, used Agents and the Nodepools tab find a NodePool by either shape (ADR-0071; the specs template step: `docs/upgrade/3.65-to-3.66.md`) |
| **A nodepool's scale-down policy** | Which servers leave when a NodePool scales down: `fewest-pods`, `least-requested` or `least-utilized` (live use, needs the hosted cluster's metrics API), else the platform default, CAPI at random. A create and a flavor give it per nodepool as `nodepools[].scale_down_policy` (a flavor presets or locks it, never to none), and the shared template writes it as the entry's `annotations: {redbull.io/scale-down-policy: ...}`, which the hostedclusters-setup chart renders onto the NodePool after its own sync-wave (a chart change; an edit may not set that sync-wave) and update-nodepool reads; drift and a flavor's per-cluster MRs write a locked one; an edit may set only one of the three, and every edit keeps the annotation as it is. The create form has a **Scale-down policy** select per nodepool (the platform default sends nothing; a flavor's locked one is read only), the flavor editor presets or locks it on each nodepool card, and Edit cluster's Nodepools view sets one per logical nodepool, written on each of its NodePools (**Mixed** while they differ; ADR-0075's 2026-12-18 amendment) in the file's text, and rolls no node; a NodePool of no logical nodepool keeps its policy edited in YAML. Needs no setting; refused while the specs project's template does not render it (`docs/upgrade/3.48-to-3.49.md`; ADR-0062's last amendment). |
| **Excluded Agent labels** | With `DAY1_EXCLUDED_AGENT_LABELS` (Agent label keys, empty by default: herzi's label for used Agents, `redbull.io/claimed` and nothing else, which herzi v2.0.1 accepts (it needs workflows orchestrator v0.1.110 or later): `docs/upgrade/3.75.0-to-3.75.1.md`; the setting takes up to 16 label keys of any name, but herzi refuses to grow the pool of a NodePool that excludes any other key, or a second one), every agent nodepool of a new cluster excludes Agents carrying one (`excludeAgentLabels`, a `DoesNotExist` each in its selector), so a freed used Agent is never bound again before herzi deletes it. The template writes it from an input Wingman sets (the create preview shows it, the form never asks); an existing cluster takes it through its own merge request (`POST /api/day1/clusters/{name}/excluded-agent-labels`), never all at once; an existing Replace NodePool's list never changes. Needs chart patch 0002 (`docs/upgrade/patches/hostedclusters-setup/`), the specs template's lines and a herzi that accepts it (`docs/upgrade/3.48-to-3.49.md` step 9; ADR-0065). |
| **Inventory Management** | An Infrastructure page (`/inventory`) for the orchestrator's server workflows, for admins only since ADR-0067 (herzi fills the customers' demand): one MCE at a time, picked by site (`?mce=<name>`, remembered per viewer), with its available Agents by InfraEnv pool and hardware, as server-scan counts them; several InfraEnvs picked by name and kept when the MCE changes (those it lacks said, not dropped), the pools searched, filtered by zone, size and servers, and sorted, under a sticky header; every MCE's add-server runs, whatever is picked, with their phase, server and error, herzi's included (a named run is a person's, a pool draw "herzi or a person"), in two parts: Now (going, or started in the last hour) and History (older, ten at a time); and, with `DAY1_ADD_SERVERS`, admins install servers (the header's **Install servers**, or a pool's row) into a pool they pick or an InfraEnv they type, by count or by name, never a server server-scan has locked; each pool shows its free servers as Ready or Needs fix and its Total, and a server that needs a fix is installed only after a confirmation that names the health checks waived; a pool's servers are those its InfraEnv's agentLabels name, as the workflow draws them, and an InfraEnv without them is marked; herzi's used Agents (free again, labelled `redbull.io/claimed`) are shown apart and never as available, with the NodePools that do not exclude the label listed by cluster, and each pool shows what herzi marked on its InfraEnv (ignored, paused, an order in flight, no hardware); no live status needed but for the used Agents and herzi's marks (ADR-0057 and its amendments). Off, admins see the button disabled with the reason. Not a fleet view. |
| **Each release deploys itself** | Wingman lives in `team-redbull/wingman` and every merge to `main` is a release (ADR-0031): its three images go to `ghcr.io/team-redbull/wingman-{day1,day2,web}`, and CI's `platform` job writes its chart into redbull-platform (`gitops/charts/wingman/`, the chart exactly with the release's three images), whose ApplicationSet syncs it wherever it runs, with that cluster's settings in its hand-kept `gitops/overrides/wingman.yaml`. No secret is in Git: day1 and day2 read an existing Secret (`secrets.existingSecret`) and the OAuthClient is made once by hand (`auth.oauthClient.create: false`). The air-gap still installs a mirrored release by Helm (ADR-0070). |
| **Platform policies** | Since 3.85.0 (ADR-0076, a draft), the Infrastructure workspace's **Policies** page (`/policies`, admins) lists the platform's rules no flavor owns, each `policies/<name>.yaml` in the day1 repo: a **limit** (`cluster-nodes`, a cluster file's replicas summed, or `mce-servers`, the servers server-scan registers to an MCE, and a `max`) or a **replacement** (a machine config deprecated for another, or the cluster's network config moved to another hardware type's template, with an optional deadline). Each row says what it finds today, measured on every read (`1 over`, `17 clusters left`), and opens to who, linked, with the flavors that still list a replacement's `from`. **New policy** is a short form per kind with a live preview of its effect; it, Edit and Remove each open a day1 merge request another admin approves in Approvals (`[Wingman/Day1] Create policy <name>`, ADR-0007). **A limit blocks growth and keeps what is over**: a create, Edit cluster, the edit of a pending merge request, a Scale or a KV cluster's create that takes a cluster over a `cluster-nodes` limit, or further over it, is refused naming the policy (422), as is Install servers for `mce-servers` (server-scan must answer); shrinking and other changes pass. A cluster over a limit says `46 / 40 nodes` under its header, and Customer MCEs marks an MCE over its server limit (`23 / 20 servers`). **A replacement reaches new things at once**: the create form, the flavor editor and new nodepools offer its `to`, never its `from` (the nodepool defaults start with `to`; where `from` is still listed it says `replaced by …`, and a flavor's next version swaps it); **and an existing cluster with a change that rolls the NodePool anyway**: when Edit cluster already changes a NodePool's configs or tuning (or adds one), its review offers each pending replacement for it as a ticked checkbox, written by day1 into the edit (never for a change of replicas, owners or labels alone, nor for a flavor cluster, whose flavor carries it). **Apply**: a cluster's page lists each replacement still pending on it (`a → b pending · Apply`, `overdue` past the deadline); Apply opens that cluster's own merge request swapping it on every NodePool that lists it (a flavor cluster links its flavor instead). Upgrades carry none. |
| **Unused configs** | Since 3.86.0 (ADR-0077, a draft), the Infrastructure workspace's **Configs** page (`/configs`, admins, after Policies) lists every machine config (`mc-files/`, never `legacy/`), network template and tuning profile (`tuning/`, shared and each cluster's own) with who uses it (`3 clusters · 1 flavor · defaults`, opened for each, linked) and when its file last changed. Used means named by a cluster file on main (its NodePools' `configs` and `tuningConfig`, its `mcFiles`; a network name counts for its template), a flavor (its latest version and every older one a cluster is on), a line an open day1 or specs merge request adds, a replacement's `to`, or the nodepool defaults; a text that does not parse counts by its words. One nothing uses is **Unused**, or **Left by a deleted cluster** for a cluster's own profile whose cluster has no file; **Unused** filters them (`?show=unused`). **Delete** opens a day1 merge request removing the file (`[Wingman/Day1] Delete config <path>`) that another admin approves, refused `409 CONFIG_IN_USE` when something names it by then; while it is open the row links it. **New machine config** writes `mc-files/<name>.bu` the same way (`Create config <path>`): a name and its Butane, which starts as a worker MachineConfig and must keep `version: {OPENSHIFT_VERSION}` (the platform CI fills in each cluster's OpenShift version), `variant: openshift` and a `metadata.name`, each rule marked as it is typed and checked again at save; a name `mc-files/` or an open MR already has is refused. A replacement whose `from` nothing uses is **done** on the Policies page, and **Retire** deletes the old config and the policy by one merge request. The Infrastructure overview's **Attention** card counts the unused configs and the policies' findings, and the sidebar's Configs entry the unused ones. Nothing is deleted by itself. |
| **Change freeze** | Since 3.88.0 (ADR-0079), an admin's red **Freeze changes** button in the top bar opens a freeze for a reason, until a date and time (shown in local time, kept in UTC), from now or a picked start (a holiday freeze), on the whole platform or chosen sites and MCEs. It is a policy, `policies/freeze-….yaml`, so saving opens its merge request (`[Wingman/Day1] Create policy freeze-…`) and a second admin approves it; meanwhile admins see a quiet "freeze waiting for approval" line. While it is active **everyone sees a red bar** in the top bar ("Changes frozen until … · reason · scope", who opened it and when it was approved on hover), the write buttons in its scope are disabled with the freeze in their hint (and a write the page still sends is refused and says why), and day1 and day2 refuse every write in its scope (`423 CHANGES_FROZEN`): a cluster's create, edit, delete, sync, import and rollout, Scale, upgrades, Install servers, an uninstall, a KV cluster's create, policies, configs and flavors (only a whole-platform freeze holds these), day2's add-ons, and merging in Approvals. A freeze's own merge request is never refused: an admin's **Lift** on the bar opens the one that ends it now (or removes one not started), approved by a second admin too. The **Policies** page lists the freezes (active, upcoming, ended) and the Infrastructure overview's **Attention** card counts the active and upcoming ones. Runs already started, merges made in GitLab itself and the platform's CI are out of its reach. |
| **Search (Ctrl K)** | Since 3.89.0 (ADR-0080), **Ctrl+K** on Windows and Linux, **⌘K** on a Mac (from anywhere, even a field; on Chrome for Windows Wingman takes it from the browser's address bar), `/` outside a field, or the top bar's **Search** button (it shows the platform's key) opens one search: clusters (by name, site or flavor), flavors, add-ons, pending MRs, pages, and for an admin the actions New cluster, New flavor and Freeze changes, the KV clusters, the Customer MCEs and the seeds. Grouped by kind, the best match first, the items opened last first; ↑/↓, Enter, Esc. It reads nothing new: the pages' own reads, only once it opens. A viewer finds nothing of the infrastructure; during a whole-platform freeze New cluster and New flavor are listed disabled with the freeze's reason. No server search yet: no read lists servers by name, serial or BMC cheaply. |
| **Other networks** | Since 3.91.0 (ADR-0081; off by default), one Wingman per air-gapped network, and the main one shows another network's Wingman **read-only**, one network at a time: a **network switch** in the top bar (`network1 \| network2`, shown once something is imported) sets which network the whole app shows, carried in the URL (`?network=network2`), with a calm `network2 · read-only · synced 4 min ago` beside it (a warning when stale or failed). The other network's day1 exports its cluster files, each cluster's drift, add-ons and (since 3.92.0) live status with its reasons, its flavors (with the older versions its clusters are on) and its policies as `wingman_export_*` gauges on `GET /export/metrics`; the operator's metrics bridge carries them into this network's Thanos, (or, since 3.92.0, the page crosses as a file kept in a ConfigMap, for networks with no route between them), and day1 imports each network every 5 minutes into memory, with server-scan's checks (a copy is replaced only by a newer, complete, non-empty export). Its Overview, Clusters, a cluster's page (Nodepools and YAML read-only, Drift, add-ons), Flavors, Policies (its freezes) and, since 3.92.0, Infrastructure, Customer MCEs and Seeds & KV Clusters read the copy through the local pages, viewers redacted as here; every write is disabled with "network2 is read-only here", and every other page says it is not available for network2: no local data is ever shown as another network's. Acting there (DataPower) is the next stage, not built. |
| **Quick Links** | A launcher page for Wingman's admins (`/quick-links`, in the Infrastructure workspace): a card for the hub Wingman runs on and for every MCE of the day1 repo, by site, each opening the cluster's ArgoCD with its console beside it, then the team's own links from a ConfigMap the chart renders (`quickLinks.sections`), in the style of the team's homepage dashboard. Wingman only lists the links and never calls them, and icons ship with Wingman (ADR-0052). |

## Deployment

See **[deploy/helm/wingman/README.md](deploy/helm/wingman/README.md)** for Helm chart deployment instructions.
Where redbull-platform's Argo CD runs, each release deploys itself: CI writes its chart there, and
the cluster's settings are that repository's `gitops/overrides/wingman.yaml`
([docs/ops/images.md](docs/ops/images.md), ADR-0070).

## API Reference

Every route needs a session token (`Authorization: Bearer <token>`, from login) except
`GET /api/auth/config`, `POST /api/auth/callback`, `POST /api/auth/dev-login`, the GitLab webhook,
day1's export for other networks (`GET /export/metrics`, its own bearer token) and the health and
metrics routes. A change needs the admin role and opens a merge request: it
answers with the MR, and nothing changes until the MR is merged. A create starts the
`provision-cluster` workflow instead, which opens the merge request (ADR-0042). Updates and deletes carry the
`last_commit_id` they were based on, and are refused with `409 REVISION_CONFLICT` if the file has
moved on (ADR-0006). Every error is an RFC 9457 problem with a stable `code` (ADR-0004). On its
own port, each service also serves its OpenAPI schema (`/openapi.json`, browsable at `/docs`).
Changes since the legacy services:
[day1](docs/notes/2026-11-07-day1-api-changes.md), [day2](docs/notes/2026-11-07-day2-api-changes.md).

### Day1 Service (Port 8001)

`site` and `mce` query parameters are optional on a cluster's routes: cluster names are unique.
They are an admin's: a viewer's cluster is found by its name, whatever they say.
A viewer never knows of a seed, a KV cluster or an MCE (ADR-0067, ADR-0068): a KV cluster is answered
as a missing cluster (`404`), every list a viewer reads leaves it out, and the sites, MCEs,
placement and Inventory Management are admins' reads (`403`). A viewer's answers have every
`mce`, file path and repo link `null`, every text with the MCEs' and KV clusters' names as
`[hidden]`, and of a diff the tenant clusters' files alone, by file name. The same holds in day2.

#### Login and build

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/auth/config` | Where the login page sends the browser, and whether dev login is on |
| `POST` | `/api/auth/callback` | Exchange the OpenShift OAuth code for a Wingman session (403 in no Wingman group) |
| `POST` | `/api/auth/dev-login` | A session without OpenShift; 404 unless `DEV_AUTH_ENABLED` |
| `GET` | `/api/auth/me` | The signed-in user and role |
| `GET` | `/api/day1/build` | The `version` and `commit` the service runs |

#### Clusters

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/clusters` | Every cluster file, each with its `kind` (`tenant` or `kv`, a KV cluster on a seed; ADR-0067); off-convention and unparsable ones are flagged, not hidden. A viewer's has no KV cluster |
| `POST` | `/api/day1/clusters` | Create a cluster from a spec: starts the platform's `provision-cluster` workflow with the new file and answers its run (`202`, ADR-0042); the workflow opens the merge request |
| `GET` | `/api/day1/clusters/{name}/provision-run` | The new cluster's provision-cluster run: the workflow's status, phase, merge request and error (404 none) |
| `POST` | `/api/day1/clusters/preview` | Exactly the file a create would hand the workflow, after every check a create runs (with placement on, the MCE against the placement rule: an override of Wingman's pick needs `placement.reason`) |
| `GET` | `/api/day1/clusters/drift-summary` | Drift of every cluster |
| `GET` | `/api/day1/clusters/name-suggestion` | A free name for a new cluster from a flavor (`?site=&mce=&flavor=`, ADR-0040; admins) |
| `POST` | `/api/day1/clusters/bulk-status` | Live status of many clusters (each `{name}`, an admin's with its `mce`; ADR-0068) |
| `GET` | `/api/day1/clusters/{name}` | The cluster's file, values, `kind` and naming (`naming.zone`: a KV cluster's zone); a KV cluster is a `404` for a viewer |
| `PATCH` | `/api/day1/clusters/{name}` | Modify the cluster (opens the MR that replaces its file) |
| `DELETE` | `/api/day1/clusters/{name}` | Delete the cluster (opens the MR that removes its file). A KV cluster's needs its name, `?confirm=<name>` (`422` otherwise), and its MR says the tenants' VM workers it hosts go with it (ADR-0067) |
| `GET` | `/api/day1/clusters/{name}/delete-workflow` | The newest delete-cluster workflow run (501 until the workflow exists, ADR-0033) |
| `POST` | `/api/day1/clusters/{name}/delete-workflow` | Start the delete-cluster workflow, with `{"confirm": true}` (admin; 501 until it exists) |
| `GET` | `/api/day1/clusters/{name}/network` | The cluster's VLAN and segment from its file, the EPG segments-manager records for that segment, and where segments-manager disagrees with the file (`ledger` is `null` when segments-manager is off; `ledger_error` when it failed, never a failed read; ADR-0039) |
| `GET` | `/api/day1/clusters/{name}/nodes` | The cluster's NodePools and their nodes from its MCE, joined to server-scan's servers and their newest uninstall runs, plus the servers no Machine leads to (admin: a viewer gets `403`; 501 when `CLUSTER_STATUS_ENABLED` is off; ADR-0038) |
| `POST` | `/api/day1/clusters/{name}/nodes/{server_id}/uninstall` | Start the platform's `uninstall-server-from-hc` workflow on one node, with `{"server_name": "<its name>"}` (admin; 501 without `SERVER_SCAN_URL` and `WORKFLOWS_API_URL`; never retried, so a lost answer is `504 AMBIGUOUS_WRITE`) |
| `GET` | `/api/day1/clusters/{name}/kv-vms` | The VMs a KV cluster runs, from its own server-scan collector (`mgr_kubevirt_<slug>` of its HostedCluster's name and of its bare `clusterName`; `matched` says which held VMs), each a node of a tenant cluster on a Customer MCE, available in an MCE's inventory or not installed yet, with its size, health, flags and its KV node (on server-scan's list since its 7.9.0), and the counts (admin: a viewer gets `403`; 501 without `SERVER_SCAN_URL`; `422` for a tenant's cluster; 502 when server-scan fails; ADR-0074) |
| `GET` | `/api/day1/upgrades` | Every cluster's newest upgrade run, open ones first, from one cached read of the orchestrator's run list: status, phase, `waiting_for`, outcome, when it started, and where day1 has the file (any signed-in user; 501 unless `DAY1_UPGRADES`; ADR-0055's amendment) |
| `GET` | `/api/day1/clusters/{name}/upgrade-targets` | What the upgrade-cluster workflow offers to upgrade the cluster to, with its NodePools (admin; may take up to a minute; an empty list is an answer; 501 unless `DAY1_UPGRADES`; ADR-0055) |
| `POST` | `/api/day1/clusters/{name}/upgrade` | Start the upgrade-cluster workflow with one target (`target_version` or `target_minor`) and what the person chose; day1 adds who asked (admin; `202` with the run; `409 UPGRADE_ALREADY_RUNNING`; a lost answer is `504 AMBIGUOUS_WRITE`) |
| `GET` | `/api/day1/clusters/{name}/upgrade-run` | The cluster's newest upgrade run in the workflow's words: status, phase, what it waits for, plan, log, outcome (404 none); a viewer's has no agent proposals (`pending_actions` empty) |
| `POST` | `/api/day1/clusters/{name}/upgrade-run/{decision}` | Send a decision (`approve`, `approve-admin-ack`, `continue`, `confirm-day2`, `pause`, `resume`, `abort`, `retry`), with `{"reason"?, "nodepool"?}`; the run's validator judges it (admin; `409 UPGRADE_DECISION_REFUSED` in its words) |
| `POST` | `/api/day1/clusters/{name}/upgrade-run/actions/{action_id}/{verdict}` | Approve or reject one of the upgrade agent's proposals (`verdict` is `approve` or `reject`; admin) |
| `GET` | `/api/day1/clusters/{name}/scale` | What Scale offers: the cluster file's NodePools on main (name by the chart's rule, InfraEnv, replicas, the scale-down policy; `locked_by` and `locked_replicas` always `null` since 3.75.0) (any signed-in user; 501 while Scale is off: `DAY1_SCALE_NODEPOOLS=false` or no `WORKFLOWS_API_URL`; ADR-0062) |
| `POST` | `/api/day1/clusters/{name}/scale` | Start the update-nodepool workflow for one NodePool: `{"nodepool", "replicas"}` (set exactly), and on a scale-down optionally either `"server_names"`, exactly the servers that leave (each node's `machine_server`), or `"scale_down_policy"` (`fewest-pods`, `least-requested`, `least-utilized`), this run's policy ahead of the NodePool's own (either on anything but a scale-down, both at once, a policy the workflow does not know, or the wrong count of names: a 422 and nothing sent; a NodePool no entry of the file renders, or `infra_env_kind`, is a 422 and nothing is sent); it commits the replicas to day1 main and syncs Argo CD itself (admin; `202` with the run; `409 SCALE_ALREADY_RUNNING` in the orchestrator's words while a scale or an upgrade of the cluster runs; a lost answer is `504 AMBIGUOUS_WRITE`, never retried; an orchestrator that has no update-nodepool yet is `502 DEPENDENCY_UNAVAILABLE` saying it is not deployed there and nothing was started) |
| `GET` | `/api/day1/clusters/{name}/scale-run` | The cluster's update-nodepool run in the workflow's words: status, phase and its child's, direction, the NodePools before and after, the servers a scale-down chose, what it ignored, the error (404 none); a viewer's names no server (`chosen` and `deleting` empty) |
| `GET` | `/api/day1/clusters/{name}/excluded-agent-labels` | Each nodepool of the cluster file on main, by its NodePool's name, what it excludes now (`excludeAgentLabels`) and whether the cluster's merge request would write the deployment's keys on it, with why (a Replace NodePool and a KubeVirt cluster's are left out), and the open merge request that already writes them, if any (`open_merge_request`) (any signed-in user; 501 while `DAY1_EXCLUDED_AGENT_LABELS` is empty; ADR-0065) |
| `POST` | `/api/day1/clusters/{name}/excluded-agent-labels` | Open that cluster's one merge request: the deployment's keys on each nodepool that lacks them, every other line kept, its text listing each NodePool left out and why; `{"last_commit_id"}` from the read guards it (admin; `201` with the MR; nothing to change is a 422 with the reasons; while an open MR already writes them, a 409 naming it) |
| `GET` | `/api/day1/clusters/{name}/current-yaml` | The file's text on the default branch |
| `GET` | `/api/day1/clusters/{name}/history` | Commits that changed the file |
| `GET` | `/api/day1/clusters/{name}/drift` | The cluster against its flavor: the locked values its file does not hold, and its missing Day2 add-ons |
| `GET` | `/api/day1/clusters/{name}/flavor-addons` | The flavor the cluster's header names, at that version, and the Day2 add-ons it lists (`team`, `name`, `version`): day2 refuses to remove one of them from the cluster (ADR-0075, point 9). `flavor` `null`: the cluster follows none; `addons` `null` with `error`: that version cannot be read (any signed-in user; a viewer's KV cluster is a `404`) |
| `POST` | `/api/day1/clusters/{name}/sync/preview` | What syncing the cluster to its flavor would write: each locked value it does not hold, the configs removed, the nodepools whose nodes roll, and what blocks it (`hardware` choices when a nodepool's network config can't be read) |
| `POST` | `/api/day1/clusters/{name}/sync` | Open one day1 MR that sets those values; refused unless `confirm_removals` names exactly the preview's removals. A sync never sets replicas (a flavor sets none since 3.75.0): `held_replicas` is always `[]` (ADR-0062's 2026-12-03 amendment). Once it is open, the same request asks day2 for the missing add-ons' install MRs, one per team, in the admin's name, and answers with day2's answer in `addons` (`opened`, `already_open`, `failed` in day2's words, `not_asked`, `not_opened`); day2 failing or not answering leaves the day1 MR open, never retried (ADR-0037's 2026-11-25 amendment) |
| `GET` | `/api/day1/clusters/{name}/status` | The HostedCluster and NodePools on the MCE hub (an admin's `?mce=`, else the cluster's folder; 501 when live status is off) |
| `GET` | `/api/day1/clusters/{name}/status/stream` | The same as server-sent events, every `DAY1_STATUS_POLL_SECONDS` |

#### Sites and MCEs (read-only, ADR-0018; admins only, ADR-0067)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/sites` | Site folders of the day1 repo |
| `GET` | `/api/day1/sites/{site}/mces` | MCE folder names under a site |
| `GET` | `/api/day1/mces` | Every MCE-level folder (or one site's, `?site=`): its `kind` (`mce`, a Customer MCE, or `seed`, with its `zone`), default mastertag, hub version, naming and cluster count |
| `GET` | `/api/day1/mces/{mce}/openshift-versions` | The releases a new cluster on the MCE may use (`upgrade/` in the day1 repo), newest first, with `problems` when its files are missing or broken |
| `GET` | `/api/day1/mces/{mce}/infraenvs` | InfraEnv names on the MCE hub (501 when live status is off) |
| `GET` | `/api/day1/mces/{mce}/node-types` | The MCE's node types, each with its zones' InfraEnvs, `source` (`hub`, or `day1` when inferred from the cluster files and the site's zones) and each zone's `confirmed` (ADR-0072; 200 with live status off too, since 3.73.0); with `DAY1_ZONE_LABEL_SPLIT` and the hub read, an InfraEnv off the convention has `zone_label: true`, its zones its Agents' zone labels, each with its `agents` (`total`, `free`, `bound`), and `unzoned_agents` (ADR-0073, 3.74.0); each zone's `spares`, its available servers: the free Agents in its InfraEnv on the MCE, herzi's buffer, used ones (`redbull.io/claimed`) left out since 3.80.10 (`null` without the hub; 3.75.0) |
| `GET` | `/api/day1/mces/{mce}/zones` | The zones a node type is spread over on the MCE: the hub's, else the site's (`DAY1_DEFAULT_ZONES` and those the day1 repo shows), with why the hub was not read (`unread`, `detail`) (ADR-0072's 2026-12-02 amendment), and `zone_label_split` (ADR-0073) |
| `GET` | `/api/day1/node-types` | Every Customer MCE's node types by name, with the MCEs that have them: the flavor editor's suggestions |
| `GET` | `/api/day1/node-types/servers` | server-scan's servers by node type and site (`?site=` keeps one), from names `ocp-<flavor>-<size>-<site>-<serial>`: `total`, the available `ready` and `needs_fix`, per zone once server-scan records one (else `any_zone`); `read: false` with why when server-scan is not configured or fails (ADR-0072's 2026-12-03 amendment, 3.75.0) |
| `GET` | `/api/day1/seeds/{seed}/kv-cluster-draft` | The next KV cluster on a seed, filled by Wingman (ADR-0069): its name (`ocp4-<lc>-kv-<site>-<zone>-<id>`, the lowest free id), zone, mastertag and the seed's offered versions, the zone's bare-metal InfraEnvs (`<flavor>-mtl-<zone>`, from the hub or the seed's files), workers (default 3, at most 40), the KV flavor (`kv_flavor`, `flavor_status` `used`, `missing` or `unreadable`, and `flavor`: its version, node type, what it gives, add-ons and locks; ADR-0069's 2026-12-19 amendment), where the owner, configs, tuning and InfraEnv come from (`sources`), the model KV cluster it copies the rest from (and the flavor its header names), the rendered file and `problems`; `?zone=&infra_env=&mastertag=&workers=` choose, `?owner_merkaz=&owner_anaf=&owner_mador=` only when no KV cluster exists; a folder that is no seed is 404 |
| `POST` | `/api/day1/seeds/{seed}/kv-clusters` | Start provision-cluster on the seed (`mce=<seed>`) with the draft's file: 202 with the run; 422 with the draft's problems, 409 when the next free name is no longer the `name` sent, or the KV flavor's version no longer the `flavor_version` sent (`null`: none; ADR-0069) |
| `GET` | `/api/day1/placement` | Where a new hosted cluster goes (`?site=&env=&version=&owner=&flavor=&need=<infra_env>:<replicas>`, repeated; `need=a,b:n` for a nodepool that draws from several InfraEnvs, ADR-0050, ADR-0064): every candidate MCE with its checks, clusters, this owner's clusters, available servers (`spare`) and free pods, and Wingman's pick with why (with live status off, the checks that read the MCE are `not_checked`); a free Agent carrying the used-Agent label is no free server (`server_pools[].used`, since 3.55.0; `node_types` until 3.66) |
| `GET` | `/api/day1/machine-configs` | The machine configs a nodepool can use (`mc-files/` in the day1 repo: static configs and network hardware types, `generic` first when the generic template exists) and the specs repo's nodepool defaults; `replacements`, what each replacement policy replaces (a config, or a hardware type, its `to`; ADR-0076) |
| `GET` | `/api/day1/tuning-profiles` | The tuning profiles a nodepool can name (`tuning/` in the day1 repo: shared `Tuned` and `PerformanceProfile` files, the clusters with their own variant, the PerformanceProfile a Tuned builds on) and the files that are not offered (ADR-0061) |

#### Create an MCE, and its nodes (admins only, ADR-0082)

Through the platform's `create-upi-cluster` and `add-server-to-upi` workflows; Wingman writes no folder itself. All but the runs, the MCEs' values and an MCE's nodes answer `501 FEATURE_DISABLED` while their setting (`DAY1_CREATE_MCES`, `DAY1_ADD_MCE_NODES`) or `WORKFLOWS_API_URL` is off. A change freeze refuses both starts (`423`).

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/mce-runs` | Whether each is offered here (`create`, `add_node`: `available`, `detail`), and both workflows' newest 50 runs: MCE, server, phase, error, who asked, the day1 merge request. `200` with the reason when nothing is configured |
| `GET` | `/api/day1/mce-values` | What each Customer MCE's `values.yaml` sets (`site`, `mce`, `values`), for a new one to start from; a file that cannot be used has its `problem` and no values |
| `POST` | `/api/day1/sites/{site}/mces` | `{name, values?}`: starts building the MCE; `202 {workflow_id}`. `values` is its `values.yaml`, one YAML mapping of at most 64 KiB. Refused before anything is sent: a name off the convention, over 27 characters, a seed's, or already in day1 at any site |
| `GET` | `/api/day1/mces/{mce}/nodes` | The MCE's (or seed's) own nodes: `source` is `hub` (the MCE itself, live status on: `role`, `state`, `pods`, `allocatable_pods`), `server-scan` (its physical workers, no state) or `null` (unknown), and `detail` says what is missing. Needs no setting of its own |
| `GET` | `/api/day1/mces/{mce}/node-candidates` | The free servers of the MCE's (or seed's) site, and why one is not offered (`reason`), with the `server_type` and `zone` it is picked by; a server whose name gives no site is last, with `site: null` |
| `POST` | `/api/day1/mces/{mce}/nodes` | `{server_names, root_device, bond_mode?}`, or `{server_type, zone?, count?, ...}` to let the workflow pick: joins up to 20 servers to the MCE's own cluster, a run each; `202 {started, already_running, failed, runs}`. `root_device`, wiped on every one of them, is `/dev/<name>` or a `/dev/disk/by-path/` link; `bond_mode` is `802.3ad` (the default) or `active-backup` |

#### Specs (presets for the create form)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/specs` | Every spec; one that does not parse carries `load_error` instead of vanishing |
| `POST` | `/api/day1/specs` | Create a spec (opens an MR) |
| `GET` | `/api/day1/specs/template` | The shared `cluster-template.j2` |
| `GET` | `/api/day1/specs/template/schema` | The template's inputs as a form schema; reserved inputs only with `?include_reserved=true` |
| `GET` | `/api/day1/specs/{name}` | One spec, with the shared template filled in |
| `PUT` | `/api/day1/specs/{name}` | Update a spec (opens an MR) |
| `DELETE` | `/api/day1/specs/{name}` | Delete a spec (opens an MR) |
| `GET` | `/api/day1/specs/{name}/history` | Commits that changed the spec's file |
| `GET` | `/api/day1/specs/{name}/at/{sha}` | The spec file's text at a commit |
| `GET` | `/api/day1/specs/{name}/clusters` | Clusters created from the spec, with their drift |
| `GET` | `/api/day1/specs/{name}/drift` | Drift of every cluster created from the spec |
| `POST` | `/api/day1/specs/{name}/import/preview` | Each picked existing cluster against the spec: whether it can join (`ready`, `relink`, `linked`, `refused`) and what will show as drift |
| `POST` | `/api/day1/specs/{name}/import` | Link up to 50 existing clusters to the spec: one MR per cluster that writes only its file's flavor header, all checked before any opens (ADR-0044). Then, in the same request, each opened cluster's missing add-ons are asked of day2, one install MR per team in the admin's name, and each item of `merge_requests` carries day2's answer in `addons`; no more are asked once day2 stops answering or after 30 s (ADR-0037's 2026-11-25 amendment) |
| `GET` | `/api/day1/specs/{name}/rollout` | The rollout of the spec's newest version, one MR per cluster that follows it, from GitLab's state; reading it starts a run when work is pending (ADR-0044) |
| `POST` | `/api/day1/specs/{name}/rollout` | Reconcile now: open the cluster MRs that are missing, failed ones included (admins; 202) |

#### Policies (admins only, ADR-0076)

A policy is `policies/<name>.yaml` in the day1 repo, a limit (`cluster-nodes` or `mce-servers`, and `max`) or a replacement (`machineConfig: {from, to}` or `networkConfig: {fromHardware, toHardware}`, an optional `deadline`), sent and returned in its file's shape. Every change opens a day1 MR (`[Wingman/Day1] Create policy <name>`) that another admin approves in Approvals. A limit refuses a write that grows a cluster or an MCE over it, or further over it (`422`, `details.problems` naming the policy): the cluster create and preview, `PATCH /api/day1/clusters/{name}`, `PUT /api/day1/approvals/{iid}`, a Scale, a KV cluster's create, and an MCE's `add-servers`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/policies` | Every policy with what it finds today: a limit's `measured` count and the clusters or MCEs `over` it (`unmeasured` with why, when server-scan does not answer), a replacement's clusters still on `from` (`on_from`, with their NodePools and flavor), the `flavors` that list it and whether the nodepool `defaults` do; `problems` when `mc-files/` lacks what it names; a file that does not parse carries `load_error` |
| `POST` | `/api/day1/policies/preview` | What a policy would find if it were saved, and whether its name `exists`; nothing is written |
| `GET` | `/api/day1/policies/{name}` | One policy and what it finds |
| `POST` | `/api/day1/policies` | Create a policy (opens an MR; 422 when `mc-files/` lacks its `to` or a hardware type, 409 when the name is taken) |
| `PUT` | `/api/day1/policies/{name}` | Change a policy, guarded by `?last_commit_id=` (opens an MR) |
| `DELETE` | `/api/day1/policies/{name}` | Remove a policy (opens an MR) |
| `POST` | `/api/day1/policies/{name}/lift` | Lift a change freeze early (ADR-0079): open the MR that sets its `until` to now, or removes one not started yet (`{last_commit_id}`); a freeze never refuses it |
| `POST` | `/api/day1/clusters/{name}/policy-swaps` | The replacements an edit of the file (`content`) may take: an offer per policy and NodePool whose configs or tuning the edit changes (none for a flavor cluster, `flavor` set), and `content` with the `chosen` ones written (`null`: every offer); nothing is written to GitLab |
| `GET` | `/api/day1/clusters/{name}/policies` | The cluster's `nodes` (its replicas summed as the chart renders them) against every `cluster-nodes` limit, each `over` or not; the replacements still `pending` on it (each with its NodePools and `overdue`) and the `flavor` it follows |
| `POST` | `/api/day1/clusters/{name}/policies/{policy}/apply` | Open the cluster's merge request that takes the pending replacement on every NodePool listing it (`{last_commit_id}`; `422` for a flavor cluster or when nothing lists it) |
| `POST` | `/api/day1/policies/{name}/retire` | A replacement whose `from` nothing uses any more (`retirement.done` in the list): open one merge request (`[Wingman/Day1] Delete policy <name>`) deleting the `from` files still in the repo (`retirement.files`) and the policy (`{last_commit_id}`; `409 CONFIG_IN_USE` while something names its `from`, `422` for a limit; ADR-0077) |

#### Change freezes (ADR-0079)

A change freeze is a policy named `freeze-…`, `spec.freeze: {reason, from, until, scope: {sites, mces}}` (`from` optional: without it, from when its MR merges; times in UTC; an empty scope is the whole platform), made, changed and lifted by MR like any policy, which another admin approves. While one is active, day1 and day2 refuse every write in its scope with `423 CHANGES_FROZEN` (`details`: `policy`, `reason`, `until`): every day1 and specs MR (a cluster's create, edit, delete, sync, import, Apply or rollout MR, a flavor's, a policy's or a config's), every workflow start (provision-cluster, Scale, an upgrade and its approval, Install servers, an uninstall), the edit of a pending MR, merging in Approvals, and day2's add-on writes and merges. What a write reaches is read from the files it changes (`sites/<site>[/<env>]/mces/<mce>/…` that MCE, `sites/<site>/…` that site, anything else the platform's, which only a whole-platform freeze holds); a workflow from its MCE. A freeze's own MR is never refused. Day2 asks day1 before each write and refuses with `502` when day1 does not answer.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/networks` | Other networks (ADR-0081): this install's `NETWORK_NAME` and each import's status (`imported`, `ok`, `stale`, `error`, `last_run_at`, `last_success_at`, `generated_at`, and the clusters, flavors and policies of its copy the caller may see). Any signed-in user; a viewer's counts are tenants' and a failure's reason is an admin's |
| `GET` | `/api/day1/networks/{network}/clusters` | Another network's copy (ADR-0081), read-only: each route below answers exactly what the local route of the same path answers. This network's links are left out; a viewer's answers are redacted as the local ones. Unknown network `404`; not imported yet (since day1 started) `503 NETWORK_NOT_IMPORTED`. No write route exists. The copy's clusters, as `GET /api/day1/clusters` (no upgrade hint) |
| `GET` | `/api/day1/networks/{network}/clusters/drift-summary` | Its clusters' drift, from the sender's answers |
| `GET` | `/api/day1/networks/{network}/clusters/bulk-status` | Every cluster's live status by name, as `POST /api/day1/clusters/bulk-status` answers, read by the sender for the copy (as old as its `generated_at`); `501` when it sends none (`CLUSTER_STATUS_ENABLED` off there, or a release before 3.92.0) |
| `GET` | `/api/day1/networks/{network}/clusters/{name}/status` | One cluster's live status with its reasons, as the sender read it; `501` as above |
| `GET` | `/api/day1/networks/{network}/clusters/{name}` | One cluster, as `GET /api/day1/clusters/{name}`; `gitlab_url` empty, no segments-manager links |
| `GET` | `/api/day1/networks/{network}/clusters/{name}/drift` | The sender's own drift answer for the cluster |
| `GET` | `/api/day1/networks/{network}/clusters/{name}/current-yaml` | The cluster file's text |
| `GET` | `/api/day1/networks/{network}/clusters/{name}/network` | The file's VLAN and segment; segments-manager is never asked |
| `GET` | `/api/day1/networks/{network}/clusters/{name}/scale` | The file's NodePools and their sizes, as Scale's options: what the Nodepools tab shows, read only |
| `GET` | `/api/day1/networks/{network}/clusters/{name}/scale-run` | Always `404`: another network's Scale runs stay in that network |
| `GET` | `/api/day1/networks/{network}/mces` | Its Customer MCEs and seeds, as `GET /api/day1/mces` (`site` keeps one; admins) |
| `GET` | `/api/day1/networks/{network}/specs` | Its flavors, as `GET /api/day1/specs` |
| `GET` | `/api/day1/networks/{network}/specs/{name}` | One flavor |
| `GET` | `/api/day1/networks/{network}/specs/{name}/clusters` | The flavor's clusters, from the sender's drift answers |
| `GET` | `/api/day1/networks/{network}/specs/{name}/drift` | The flavor's clusters' drift |
| `GET` | `/api/day1/networks/{network}/policies` | Its policies as an admin of the sender reads them; each freeze's state now (admins) |
| `GET` | `/api/day1/networks/{network}/freezes` | Its freezes now; none pending here |
| `GET` | `/api/day1/networks/{network}/day2/clusters/{name}/addons` | day2's answer about the cluster's add-ons, as the sender's day2 gave it; unknown is `502` |
| `GET` | `/api/day1/freezes` | Every change freeze (ADR-0079), newest end first, each `active`, `upcoming` or `ended`, with its reason, `starts`, `started_at` (else when its MR merged), `until`, scope (`whole_platform`, `sites`, and for an admin `mces`) and who opened it; an admin's also lists the freezes' MRs still open (`pending`). Any signed-in user: the red bar is for everyone; day2 asks it before each write |

#### Configs (admins only, ADR-0077)

Every file Wingman reads as a config: `mc-files/`'s static configs (not `legacy/`) and network templates, `tuning/`'s profiles and each cluster's variants. A file is used when a cluster file on main (its NodePools' `configs` and `tuningConfig`, its `mcFiles`; a network name counts for its template), a flavor (its latest version and every older one a cluster is on), an open day1 or specs merge request (any word on a line it adds), a replacement policy's `to`, or the nodepool defaults names it; a text that does not parse counts by its words. Nothing is deleted by itself.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/configs` | Every config with its `kind`, `path`, `state` (`used`, `unused`, or `orphaned`: a tuning variant whose cluster has no file), `used_by` (clusters with their NodePools, flavors with their versions, open merge requests, policies, `defaults`), `replaced_by` (the replacements whose `from` it is), `deleting` (an open MR that deletes it) and `last_change`; `last_commit_id`, the commit they were read at |
| `POST` | `/api/day1/configs/preview` | New machine config's check, nothing written (`{name, butane}`): the `path` it is saved to, `name_problems`, the file that has the name already (`taken`), and each Butane rule (`yaml`, `variant`, `metadata-name`, `version`) kept, broken with its `detail`, or unchecked |
| `POST` | `/api/day1/configs` | Open the day1 merge request that adds `mc-files/<name>.bu` (`[Wingman/Day1] Create config <path>`), checked again: `422` with every broken rule (a `version` other than `{OPENSHIFT_VERSION}`, a `variant` other than `openshift`, no `metadata.name`, text that is not YAML once the placeholder is filled in, a name the CI resolves elsewhere), `409` when `mc-files/` or an open MR already has the name |
| `DELETE` | `/api/day1/configs` | Open the day1 merge request that deletes one file nothing uses (`?path=&last_commit_id=`; `[Wingman/Day1] Delete config <path>`), checked again with fresh merge-request lists: `409 CONFIG_IN_USE` when something names it now (`details.problems` says what), `409` when an open MR already deletes it or the file moved since the read, `404` for a path that is no listed config |

#### Approvals and audit

An MR is `(repo, iid)`: `?repo=day1` (the default) or `?repo=specs` (ADR-0007).

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/approvals` | Open Wingman MRs in both projects, and the `provision-cluster` workflow's open day1 MRs (on `provision-cluster/<stem>`), marked `"opened_by_workflow": "provision-cluster"` (`null` on Wingman's): view only, they are reviewed and merged in GitLab (ADR-0042's amendment) |
| `GET` | `/api/day1/approvals/{iid}` | One MR and its diff; `mr.sha` is what an approval must name |
| `PUT` | `/api/day1/approvals/{iid}` | Commit edited files on top of the MR's branch (never a force-push) |
| `POST` | `/api/day1/approvals/{iid}/approve` | Approve and merge the reviewed commit (403 for the requester, 409 if the branch moved) |
| `POST` | `/api/day1/approvals/{iid}/reject` | Close the MR without merging |
| `GET` | `/api/day1/approvals/{iid}/rollout` | What merging a spec's MR will open: one MR per cluster, and the clusters that roll nodes, lose configs or need a decision (ADR-0044) |
| `GET` | `/api/day1/audit/commits` | Newest commits on both default branches (`?per_page=&page=`) |
| `GET` | `/api/day1/audit/merge-requests` | Newest Wingman MRs in both projects, any state |
| `GET` | `/api/day1/audit/commits/{repo}/{sha}/diff` | What one commit changed |
| `POST` | `/api/webhooks/gitlab` | Clear what a push or MR event in the day1 or specs project made stale (`X-Gitlab-Token`; 404 unless `GITLAB_WEBHOOK_SECRET` is set) |

#### Quick Links (admins only, ADR-0052)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/quick-links` | The launcher's sections and cards: the hub and every MCE's ArgoCD and console, by site, then the links file's sections, with the links file's problems ([API note](docs/notes/2026-11-12-quick-links-api.md)) |

#### Platforms (admins only; ADR-0066)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/platforms` | The systems the Infrastructure sidebar links out to (ADR-0066, ADR-0067): `{"platforms": [{"id", "name", "url"}]}`, segments-manager (`segments`, "Segments Manager") then server-scan (`server-scan`, "Server Scan"), each only when day1 is configured for it; `url` is its own UI (`SEGMENTS_MANAGER_UI_URL` or `SERVER_SCAN_UI_URL`, else its API's URL), which the sidebar opens in a new tab under `name`. Read from the settings: nothing is called |

#### Inventory Management (admins only, ADR-0057 and ADR-0067)

Each MCE's available Agents by InfraEnv pool, as server-scan counts them, the add-server runs, and installing servers through the platform's `add-server-to-mce` workflow. `501 FEATURE_DISABLED` while `SERVER_SCAN_URL` is empty (the runs: `WORKFLOWS_API_URL`; installing: `DAY1_ADD_SERVERS`). Live status is not needed: without it, an MCE's pools are the InfraEnvs its cluster files name, and any InfraEnv may be typed (ADR-0057's amendment) ([API note](docs/notes/2026-11-13-inventory-management-api.md)).

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day1/inventory` | Every day1 MCE: its servers, those in clusters and the available Agents (`INSTALLED_TO_INVENTORY`), by InfraEnv pool and hardware, the free servers a pool draw could pick (`ready`), those that need a fix (`needs_fix`) and the `total` (since 3.38.0); `infra_envs_from` says whether the pools are the MCE's InfraEnvs (`mce`) or those its day1 cluster files name (`day1`, live status off or unreadable); herzi's used Agents apart (`used`, `pools[].used`, read from the MCE by the used-Agent label alone; `used_labels`) and the agent nodepools that do not exclude it (`unguarded`), and herzi's marks on each pool's InfraEnv (`pools[].herzi`, since 3.55.0) |
| `GET` | `/api/day1/inventory/runs` | The newest add-server runs, herzi's and people's: MCE, InfraEnv, slot or server, phase, error; `origin` `named` (a person) or `pool` (herzi or a person) |
| `GET` | `/api/day1/inventory/mces/{mce}/infra-envs/{infra_env}/candidates` | A pool's `AVAILABLE` servers for a named install: name, hardware, health, server-scan's lock, why one is not offered (locked, in maintenance, contested), whether it is `ready` or needs a fix (`health_problems`), and the `max_health` a named install of it asks (`null`: no tier takes it). Any InfraEnv that is a DNS label (422 otherwise); 404 only for an MCE day1 lacks |
| `POST` | `/api/day1/inventory/mces/{mce}/infra-envs/{infra_env}/add-servers` | `{count}` or `{server_names}` (1-20), with `max_health` (`WARNING`, `MAJOR` or `CRITICAL`, the worst server-scan tier accepted; `HEALTHY` by default) beside either: a pool draw's runs take the best tier they find, named servers are taken when within it (a named server no tier takes, its BMC unreachable or its health unknown, is a 422): start one `add-server-to-mce` run per server (`202`, per run), with no MCE read: the workflow checks the InfraEnv (a DNS label, 422 otherwise; 404 only for an MCE day1 lacks). Never retried: sent again, it installs more. `409 ADD_SERVER_ALREADY_RUNNING`, `504 AMBIGUOUS_WRITE` (look at the runs first) |

### Day2 Service (Port 8002)

`{cluster}` is a cluster id (`hub`, `mce:<site>:<env>:<mce>`,
`hosted:<site>:<env>:<mce>:<cluster>`, `upi:<site>:<env>:<cluster>`) or a bare
name that names one destination (`?mce=` when it names more than one).
A viewer knows of the tenants' hosted clusters alone (ADR-0067, ADR-0068): the
hub, the UPI clusters, every MCE hub (seeds included) and every KV cluster are
left out of their lists, and naming one, or any id or `hub`, is the unknown
cluster's `404`. A viewer names a cluster by its bare name (`?mce=` and a
body's `mce` are ignored); in their answers its `id` is that name, `mce`,
`argo` and `gitlab_url` are `null`, a path in its own folder starts at the
cluster (`<cluster>/<chart>/values.yaml`), and every text has the MCEs', the
hub's, the UPI and KV clusters' names as `[hidden]`. Their approvals, audit,
lints, fleet defaults and add-on pages are the tenants' and the hosted
clusters' scope's alone, and of a diff they read a tenant's own files and the
team's `operators/` and `defaults/hosted-clusters/` files.

#### Catalog and lints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day2/build` | The `version` and `commit` the service runs |
| `GET` | `/api/day2/gitlab-info` | Where the sigs group lives, for links |
| `GET` | `/api/day2/teams` | Every team: each project directly in the sigs group, and whether Wingman may write there |
| `GET` | `/api/day2/teams/{team}` | One team, and whether Wingman may write there |
| `GET` | `/api/day2/addons` | Every catalog entry (`operators/<chart>/`), or one team's (`?team=`) |
| `GET` | `/api/day2/addons/{team}/{addon}` | One catalog entry |
| `GET` | `/api/day2/addons/{team}/{addon}/versions` | The chart repo's branches, default branch first |
| `GET` | `/api/day2/addons/{team}/{addon}/values` | The chart's own `values.yaml` at `?version=` |
| `GET` | `/api/day2/lints` | Every check on the team repos (`?team=`): render_chain.py's rules plus Wingman's own |

#### Authoring add-ons and fleet defaults

An add-on is a chart in a team's catalog (`operators/<chart>/` in the team
repo) and the fleet defaults built from it. A team is written
to only if it gave Wingman's GitLab account Developer on its own project: as a
member, from a group above the project, or through a group the project is
shared with (otherwise `403 TEAM_READ_ONLY`, ADR-0043). A team whose access
GitLab does not answer is read-only until it does. Every write takes
`?dry_run=true` (the plan, nothing opened): its `impact` lists every
destination whose app goes, comes or changes, and what goes or changes is
confirmed by id (`confirm_changes`) with the preview's `digest`
(`expected_digest`); a repo that moved since the preview is `409`
`plan-changed` (ADR-0053). The web-visible shapes:
`docs/notes/2026-11-12-operators-page-api.md`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day2/teams/{team}/addon-template` | What a new add-on starts from: the team's usual sync options and chart repos, and each fleet scope's reach (admins only, ADR-0068) |
| `POST` | `/api/day2/addons/{team}` | Add an add-on to the team's catalog, optionally as a fleet default (opens an MR) |
| `PUT` | `/api/day2/addons/{team}/{addon}` | Edit the add-on (the API's team default): deploy config (edited in place), sync options, Sig values, and its OCP-version pins added, changed and removed (`ocp_versions`), all in one MR |
| `GET` | `/api/day2/fleet-defaults` | Every `defaults/<scope>/<chart>/` (`?team=`), with its reach and sync options |
| `POST` | `/api/day2/addons/{team}/{addon}/defaults/{scope}` | Make it a fleet default; clusters that have it in their own folder move into it (opens an MR) |
| `PUT` | `/api/day2/addons/{team}/{addon}/defaults/{scope}` | Edit a fleet default's values and sync options (opens an MR) |
| `GET` | `/api/day2/teams/{team}/addons` | The team's add-ons: its catalog, plus fleet defaults of charts not in it |
| `GET` | `/api/day2/teams/{team}/addons/{addon}` | One add-on: its files, OCP-version pins, and per scope every destination and how the default stands there |
| `GET` | `/api/day2/teams/{team}/operators` | Deprecated: 3.12.0's path of `/teams/{team}/addons` |
| `GET` | `/api/day2/teams/{team}/operators/{operator}` | Deprecated: 3.12.0's path of `/teams/{team}/addons/{addon}` |
| `PUT` | `/api/day2/addons/{team}/{addon}/defaults/{scope}/destinations/{cluster}/values` | One MCE's, hosted cluster's or UPI cluster's `values-<name>.yaml` of a fleet default (opens an MR) |
| `PUT` | `/api/day2/addons/{team}/{addon}/defaults/{scope}/envs/{env}/values` | One env's `values-<env>.yaml` (prod, prep, test or dev) of a fleet default (opens an MR) |
| `POST` | `/api/day2/addons/{team}/{addon}/mce-installs` | Deploy it on specific MCEs: one install MR per MCE, in each one's own `in-cluster/<chart>/` (an MCE default of it is refused, the XOR rule) |
| `POST` | `/api/day2/addons/{team}/{addon}/ocp-versions` | Add an OCP-version pin, `operators/<addon>/ocp-versions/<version>/`: a full version (`4.16.27`), the chart revision there, and its values (opens an MR) |
| `PUT` | `/api/day2/addons/{team}/{addon}/ocp-versions/{version}` | Change a pin's revision (edited in place) or its values (opens an MR) |
| `DELETE` | `/api/day2/addons/{team}/{addon}/ocp-versions/{version}` | Remove a pin: destinations at that version get the add-on's revision again (opens an MR) |

#### Destinations and their charts

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day2/clusters` | Every destination from day1 and the team repos (`?kind=&site=&env=`); a viewer's are the tenants' hosted clusters, by name (ADR-0067, ADR-0068) |
| `GET` | `/api/day2/clusters/{cluster}` | One destination |
| `GET` | `/api/day2/clusters/{cluster}/addons` | The charts on it: its own folders and fleet defaults |
| `GET` | `/api/day2/clusters/{cluster}/addons/{team}/{addon}` | The chart's merged values, layer by layer, with provenance |
| `POST` | `/api/day2/clusters/{cluster}/addons/{team}/{addon}` | Install the chart (opens an MR) |
| `PUT` | `/api/day2/clusters/{cluster}/addons/{team}/{addon}` | Change its values or revision (opens an MR) |
| `DELETE` | `/api/day2/clusters/{cluster}/addons/{team}/{addon}` | Remove its folder (opens an MR); ArgoCD orphans the workload, which keeps running. Refused for a fleet default (`fleet-default-remove`) and, on a hosted cluster, for an add-on its flavor lists (`422`, `flavor-addon`, naming the flavor and version: day2 asks day1's `flavor-addons` in the admin's name; ADR-0075, point 9); when day1 cannot tell, refused too (`422` `flavor-unknown`, or `502 DEPENDENCY_UNAVAILABLE`) |
| `POST` | `/api/day2/clusters/{cluster}/addons/bulk` | Install several charts: one MR per team, all validated before any opens |
| `POST` | `/api/day2/merge-preview` | The merged values with edited cluster values, before writing them |
| `GET` | `/api/day2/clusters/{cluster}/history` | Commits that touched the destination's folders, across team repos |
| `GET` | `/api/day2/clusters/{cluster}/upgrade-check` | Version-pinned charts that would fall back to the add-on's revision at `?to=` |

#### Approvals and audit

An MR is `(team, iid)`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/day2/approvals` | Open Wingman MRs across every team repo, newest first |
| `GET` | `/api/day2/approvals/{team}/{iid}` | One MR and its diff |
| `PUT` | `/api/day2/approvals/{team}/{iid}` | Push edits of files the MR changes onto its branch |
| `POST` | `/api/day2/approvals/{team}/{iid}/approve` | Approve and merge the reviewed commit (403 for your own change, 409 if it moved) |
| `POST` | `/api/day2/approvals/{team}/{iid}/reject` | Close without merging |
| `GET` | `/api/day2/audit/commits` | Commits across team repos, newest first (`?per_page=&page=`) |
| `GET` | `/api/day2/audit/merge-requests` | Wingman MRs in any state across team repos |
| `GET` | `/api/day2/audit/commits/{sha}/diff` | What a commit changed, in the team repo that has it (`?team=`) |

### Health and metrics (both services)

On each service's own port: nginx routes only `/api/...` to the services, so these are not
reachable through the Route.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health/live` | The process serves requests (the liveness probe); never checks dependencies |
| `GET` | `/healthz` | The same, at the legacy probe path |
| `GET` | `/health/ready` | Every readiness check passes; 503 otherwise (the readiness probe). The GitLab check runs only until it first passes: after that, a GitLab outage leaves the pod ready and requests report it (ADR-0054) |
| `GET` | `/metrics` | Prometheus metrics (`docs/ops/metrics.md`) |
| `GET` | `/export/metrics` | day1 only, with `NETWORK_EXPORT_ENABLED` (ADR-0081): this network's clusters, flavors and policies as `wingman_export_*` gauges for the operator's metrics bridge, behind `NETWORK_EXPORT_TOKEN` when set. The chart's nginx routes this one path to day1, so the bridge scrapes `https://<route host>/export/metrics` |

## Environment Variables

Both services read their settings at start-up and refuse an unsafe or
incomplete configuration (ADR-0009). The chart sets them
(`deploy/helm/wingman/templates/configmap.yaml`, `secret.yaml`);
`tests/repo/test_chart_env_contract.py` fails when the chart and the settings
classes disagree. Defaults are in
`packages/wingman-core/src/wingman_core/settings.py` (shared) and each
service's `settings.py`.

### Both services

```env
# Required
JWT_SECRET_KEY=at-least-32-characters      # the same for day1 and day2
GITLAB_URL=https://gitlab.example.com      # not needed with WINGMAN_GIT_BACKEND=fake
GITLAB_TOKEN=<service account token>       # not needed with WINGMAN_GIT_BACKEND=fake

# Optional
GITLAB_VERIFY_TLS=true                     # an internal CA goes in SSL_CERT_FILE
GITLAB_CONNECT_TIMEOUT_SECONDS=5
GITLAB_READ_TIMEOUT_SECONDS=20
JWT_EXPIRY_HOURS=8                         # 1 to 24
WINGMAN_ADMIN_GROUPS=wingman-admins        # comma-separated OpenShift groups
WINGMAN_VIEWER_GROUPS=wingman-viewers
WINGMAN_ENVIRONMENT=production             # development or test allow the fake backend
WINGMAN_GIT_BACKEND=gitlab                 # fake: in-memory, seeded from WINGMAN_FIXTURES_DIR
WINGMAN_FIXTURES_DIR=                      # default dev/gitlab-fixtures
WINGMAN_VERSION=dev                        # set by the image (docs/ops/images.md)
WINGMAN_COMMIT=unknown                     # set by the image
```

### Day1 Service

```env
# Required
DAY1_GITLAB_PROJECT_ID=gitops-day1/platform-config   # a numeric id or a group/project path
SPECS_GITLAB_PROJECT_ID=wingman/cluster-specs

# Login: complete OpenShift OAuth settings, or dev login (never in production)
OPENSHIFT_OAUTH_HOST=oauth-openshift.apps.example.com
OPENSHIFT_API_HOST=api.example.com:6443
OPENSHIFT_OAUTH_CLIENT_ID=wingman-app
OPENSHIFT_OAUTH_CLIENT_SECRET=<secret>
OPENSHIFT_OAUTH_REDIRECT_URI=https://wingman.apps.example.com/login
OPENSHIFT_SSL_VERIFY=true                 # true, false, or a CA bundle path
OPENSHIFT_TIMEOUT_SECONDS=10
DEV_AUTH_ENABLED=false
DEV_AUTH_SECRET=                          # at least 32 characters when dev login is on

# Optional
SPECS_ROOT_PATH=specs                     # the spec files' folder in the specs project
DAY1_CLUSTER_NAME_STRIP_PREFIX=ocp4-      # ADR-0015: "" for the GitHub sandbox (legacy name: MCE_CLUSTER_NAME_PREFIX)
DAY1_CACHE_TTL_SECONDS=30                 # at most 60 (ADR-0011); how often a branch head is checked (ADR-0035)
GITLAB_WEBHOOK_SECRET=                    # empty: the webhook answers 404
DAY2_SERVICE_URL=http://wingman-day2:8002 # for drift
DAY2_TIMEOUT_SECONDS=5

# Live MCE status (enables the InfraEnv dropdown, cluster health and the nodes by NodePool;
# the nodes need more MCE reads: deploy/helm/wingman/README.md, the MCE token's RBAC)
CLUSTER_STATUS_ENABLED=false
MCE_API_DOMAIN=mgmt.example.com           # https://api.<mce>.<domain>:6443
MCE_TOKENS_FILE=/etc/wingman/mce-tokens/tokens  # YAML: <mce>: <token>, or <mce>: {token: <token>, url: https://<host>:<port>} (ADR-0045)
MCE_SSL_VERIFY=true                       # true, false, or a CA bundle path
MCE_TIMEOUT_SECONDS=10
MCE_INFRAENV_NAMESPACE=                   # empty = all namespaces (the chart does not set it yet)
MCE_INFRAENV_CACHE_SECONDS=600            # how long a hub's InfraEnv list is kept; 0 = read every time
DAY1_KV_FLAVOR=kv                         # the flavor Create KV cluster builds a new KV cluster from (ADR-0069, 2026-12-19); none of that name: the newest KV cluster alone
DAY1_DEFAULT_ZONES=az1,az2,az3            # every site's zones where an MCE is not read (ADR-0072, 2026-12-02): a node type's NodePools spread over these plus any zone the day1 repo shows on the site; empty: the repo's alone
DAY1_STATUS_POLL_SECONDS=30               # the live status stream (the chart does not set it yet)

# Other networks (ADR-0081; the chart's networkHandoff), off by default
NETWORK_NAME=                             # this install's network, a DNS label (network1); empty: a single-network install
NETWORK_SITE_PREFIX=                      # what this network's cluster and MCE names put before the site when its folders do not (f: ocp4-prod-web-fsite1-a under sites/site1/), so no two networks have a cluster of one name; new names carry it, existing ones read either way (ADR-0014)
NETWORK_EXPORT_ENABLED=false              # serves GET /export/metrics for the metrics bridge
NETWORK_EXPORT_TOKEN=                     # the export's bearer token, from a Secret; empty: the export asks for none
NETWORK_IMPORTS=[]                        # JSON list: network, url, mode (thanos|direct|file), token_file, ca_file, insecure_skip_tls_verify, network_label, max_age_seconds, timeout_seconds; mode file reads file, a page carried over by hand, and no url; an unknown key refuses the start
NETWORK_IMPORT_INTERVAL_SECONDS=300       # how often each network is imported (30 to 3600)
NETWORK_IMPORT_STALE_AFTER_SECONDS=1800   # an import with no success for longer is stale (the indicator warns)

# The workflows orchestrator, required: every create starts provision-cluster there (ADR-0042), and node
# uninstall (ADR-0038), upgrades, Scale and adding servers start its other workflows. server-scan, optional,
# adds the nodes' servers and feeds placement (ADR-0050), Inventory Management (ADR-0057) and the Infrastructure sidebar's link
SERVER_SCAN_URL=                          # e.g. http://server-scan-api.<ns>.svc:8000; empty: nodes without servers, no uninstall, no Inventory Management, no link out in Infrastructure's sidebar
SERVER_SCAN_UI_URL=                       # server-scan's UI, where node links and the Infrastructure sidebar's link point; default SERVER_SCAN_URL
SERVER_SCAN_TOKEN=                        # a server-scan viewer token (Bearer), from a Secret, for every read; empty: no header
SERVER_SCAN_SSL_VERIFY=true               # true, false, or a CA bundle path
SERVER_SCAN_TIMEOUT_SECONDS=10
WORKFLOWS_API_URL=                        # required, e.g. http://workflows-orchestrator-api.<ns>.svc:8080; production refuses to start without it, development creates on an in-memory stand-in; needs SERVER_SCAN_URL
WORKFLOWS_SSL_VERIFY=true                 # true, false, or a CA bundle path
WORKFLOWS_TIMEOUT_SECONDS=10
DAY1_FAKE_FLEET=false                     # development only: an MCE, server-scan, the orchestrator and segments-manager in memory, from dev/fleet-fixtures
DAY1_UPGRADES=false                       # upgrades through the upgrade-cluster workflow (ADR-0055); needs WORKFLOWS_API_URL; on, an edit may not change versions
WORKFLOWS_TARGETS_TIMEOUT_SECONDS=65      # the upgrade targets read: the orchestrator waits up to 60 s for it
PLACEMENT_MIN_FREE_PODS=70                # MCE placement (ADR-0050; checked when CLUSTER_STATUS_ENABLED): the free pods on its workers an MCE needs, the cost of one hosted control plane
DAY1_ADD_SERVERS=false                    # Inventory Management (ADR-0057): admins install servers into an MCE's InfraEnv pool through add-server-to-mce; needs WORKFLOWS_API_URL, not live status
DAY1_CREATE_MCES=false                    # Create MCE on Customer MCEs through create-upi-cluster (ADR-0082): it builds the cluster and opens the day1 merge request; needs WORKFLOWS_API_URL and an orchestrator that has the workflow
DAY1_ADD_MCE_NODES=false                  # nodes for an MCE or a seed itself through add-server-to-upi (ADR-0082), named or picked by type and zone; needs WORKFLOWS_API_URL (and SERVER_SCAN_URL) and orchestrator v0.1.130 or later
DAY1_SCALE_NODEPOOLS=true                 # Scale on the Nodepools tab through update-nodepool (ADR-0062), on by default; only with WORKFLOWS_API_URL (without it no Scale, nothing fails), not live status; false turns it off; on, no merge request changes an existing NodePool's replicas
DAY1_MULTI_INFRAENV_NODEPOOLS=false       # a nodepool may draw from several InfraEnvs, nodepool[].additionalInfraEnvNames (ADR-0064); parked: leave it off, the chart and the specs template don't carry the key; off, Wingman never writes it
DAY1_ZONE_LABEL_SPLIT=false               # an InfraEnv off the naming convention split by its Agents' topology.kubernetes.io/zone labels, one NodePool per zone selecting its zone's Agents (ADR-0073); needs CLUSTER_STATUS_ENABLED, hostedclusters-setup patch 0003, the specs template's match_agent_labels lines, and a herzi that accepts the zone label (docs/upgrade/3.73-to-3.74.md); off: such an InfraEnv is one NodePool
DAY1_EXCLUDED_AGENT_LABELS=               # Agent label keys every agent NodePool excludes (ADR-0065), comma-separated: herzi's label for used Agents, redbull.io/claimed and nothing else (herzi v2.0.1+ accepts only that key, docs/upgrade/3.75.0-to-3.75.1.md); written on new clusters' nodepools (excludeAgentLabels), an existing cluster's through its own MR; empty: no NodePool changes

# segments-manager: the cluster's EPG, checked against the file (ADR-0039), and the Infrastructure sidebar's link; off by default; read only
SEGMENTS_MANAGER_URL=                     # its API, e.g. http://segments-manager.<ns>.svc:8000; empty: no EPG, no link out in Infrastructure's sidebar
SEGMENTS_MANAGER_UI_URL=                  # where the cluster page's links and the Infrastructure sidebar's link point (its UI); default SEGMENTS_MANAGER_URL; both empty: no link
SEGMENTS_MANAGER_SSL_VERIFY=true          # true, false, or a CA bundle path
SEGMENTS_MANAGER_TIMEOUT_SECONDS=5

# Quick Links: the launcher page (ADR-0052; admins only)
QUICK_LINKS_FILE=/etc/wingman/quick-links/links.yaml   # the team's links (the chart's ConfigMap); re-read on every page load; missing: none
QUICK_LINKS_HUB_NAME=                     # the hub Wingman runs on, as in apps.<name>.<domain>; empty: no hub card
QUICK_LINKS_HUB_DOMAIN=                   # the hub's domain; default QUICK_LINKS_DOMAIN
QUICK_LINKS_DOMAIN=                       # the MCEs' domain; default MCE_API_DOMAIN
QUICK_LINKS_ARGOCD_URL_TEMPLATE=https://openshift-gitops-server-openshift-gitops.apps.{cluster}.{domain}
QUICK_LINKS_CONSOLE_URL_TEMPLATE=https://console-openshift-console.apps.{cluster}.{domain}
```

### Day2 Service

```env
# Required
DAY2_SIGS_GROUP_PATH=gitops-day2-prod/sigs           # every project directly in it is a team
DAY1_GITLAB_PROJECT_ID=gitops-day1/platform-config   # read-only for day2 (versions, hosted clusters)

# Optional
DAY2_GITOPS_BRANCH=main          # the branch the platform reads; MRs target it
DAY2_CACHE_TTL_SECONDS=15        # at most 60 (ADR-0011); how often a branch head is checked (ADR-0035)
DAY1_SERVICE_URL=http://wingman-day1:8001  # asked what a hosted cluster's flavor lists before an add-on is removed (ADR-0075)
DAY1_TIMEOUT_SECONDS=5
```

### Frontend

The web app uses relative API paths (`/api/day1`, `/api/day2`, `/api/auth`) — no build-time env vars
are required. In a deployment nginx routes them to the services; locally, `next dev` proxies them when
`WINGMAN_DEV_DAY1_URL` and `WINGMAN_DEV_DAY2_URL` are set (development server only; see
[apps/web/README.md](apps/web/README.md#running-against-local-services)).

## Development Setup

See **[DEVELOPMENT.md](DEVELOPMENT.md)** for running the stack locally, the code's layout, testing and contributing, and **[docs/architecture.md](docs/architecture.md)** for how the pieces fit.

### Prerequisites

- Node.js 24+
- Python 3.13+ and [uv](https://docs.astral.sh/uv/)
- Podman or Docker (images, and the local GitLab)
- A GitLab instance, or none: the services can run on an in-memory GitLab
- An OpenShift cluster for OAuth, or dev login locally

### Local Development

```bash
uv sync --locked --all-packages --all-groups --all-extras
cd apps/web && npm ci
```

Then start both services on the in-memory GitLab and the web dev server in front of them, as
[DEVELOPMENT.md](DEVELOPMENT.md#running-locally) shows.

### Docker Build

Every merge to main is a release: CI computes its version from the Conventional Commit
subjects, tags it `v3.0.1`, and publishes the images as `3.0.1` (plus the moving `3.0`, `3`,
`latest` and a `sha-<short sha>` tag). Production deploys a full version, never `latest`, so
every release is traceable and rollbacks are one command (docs/ops/images.md).

To build a release yourself, check out its tag and name the images by its version:

```bash
git checkout v3.0.1
VERSION=3.0.1
COMMIT=$(git rev-parse HEAD)

# Build all three for production (linux/amd64, clean)
docker buildx build --platform linux/amd64 --no-cache --build-arg VERSION=$VERSION --build-arg COMMIT=$COMMIT -t wingman-day1:$VERSION -f apps/day1-service/Dockerfile . --load
docker buildx build --platform linux/amd64 --no-cache --build-arg VERSION=$VERSION --build-arg COMMIT=$COMMIT -t wingman-day2:$VERSION -f apps/day2-service/Dockerfile . --load
docker buildx build --platform linux/amd64 --no-cache --build-arg VERSION=$VERSION --build-arg COMMIT=$COMMIT -t wingman-web:$VERSION -f apps/web/Dockerfile . --load

# Save for air-gapped / on-prem transfer
docker save wingman-day1:$VERSION | gzip > wingman-day1-$VERSION.tar.gz
docker save wingman-day2:$VERSION | gzip > wingman-day2-$VERSION.tar.gz
docker save wingman-web:$VERSION  | gzip > wingman-web-$VERSION.tar.gz
```

Deploy them with `--set image.day1.tag=$VERSION --set image.day2.tag=$VERSION --set image.web.tag=$VERSION`
(or set the tags in your values file).

## Authentication & Authorization

### Authentication Flow

1. The login page asks `GET /api/auth/config` where to send the browser, and redirects to OpenShift OAuth
2. User authenticates with OpenShift credentials
3. OpenShift redirects back to `/login` with an authorization code, which the page sends to `POST /api/auth/callback`
4. Day1 exchanges the code for an OpenShift access token
5. Day1 fetches the user and their groups from the OpenShift API
6. Day1 issues a JWT with the role embedded (day2 checks it with the same `JWT_SECRET_KEY`)
7. Frontend stores JWT, includes in Authorization header

### RBAC

Roles are determined by OpenShift group membership:

| Role | Groups | Permissions |
|------|--------|-------------|
| **admin** | `WINGMAN_ADMIN_GROUPS` | Full access (create, update, delete, approve) |
| **viewer** | `WINGMAN_VIEWER_GROUPS` | Read-only access, without a cluster's nodes (the servers it runs on): the Nodepools tab's cards without nodes and no nodes under a nodepool, `GET …/clusters/{name}/nodes` is a `403`, a scale run names no server and an upgrade run has no agent proposals (ADR-0038); NodePool replicas and ready counts stay |

The role is embedded in the JWT at login time and validated on each request. Someone in
neither group cannot sign in; admin wins over viewer.

## GitLab Structure

### Day1 and specs repositories

```
gitops-day1/platform-config/            # DAY1_GITLAB_PROJECT_ID
├── sites/
│   ├── configValues.yaml
│   └── {site}/
│       ├── values.yaml
│       └── mces/{mce}/
│           ├── values.yaml                     # the MCE's defaults: its mastertag prefills a new cluster's version, when the MCE offers it
│           ├── version.yaml                    # the hub's own version
│           └── hostedClusters/{cluster}.yaml   # one values file per hosted cluster: the only file Wingman writes here
└── upgrade/                            # read by the cluster-upgrade workflow and by Wingman (ADR-0034)
    ├── ladder.yaml                     # the verified releases, one or more per minor
    └── mces/{mce}.yaml                 # the minors the MCE can host: the create form offers the ladder's rungs in them

wingman/cluster-specs/                  # SPECS_GITLAB_PROJECT_ID
├── cluster-template.j2                 # the shared template every cluster file is rendered from
└── specs/{name}.yaml                   # one file per spec (SPECS_ROOT_PATH)
```

### Day2 Repository (Addons)

Each team is a project directly in the sigs group, laid out as the
gitops-day2 platform reads it (a folder existing is the registration;
details in `docs/ecosystem/notes/day2-kubevirt.md` and ADR-0020):

```
sigs/<team>/
├── operators/<chart>/{<chart>.yaml, values.yaml}         # the add-on: deploy config, Sig values (+ ocp-versions/<v>/ pins)
├── defaults/{hub,mces,hosted-clusters,upi}/<chart>/       # fleet defaults (+ exclusions.yaml)
└── sites/<site>/<env>/
    ├── mces/<mce>/in-cluster/<chart>/                     # charts on the MCE hub
    ├── mces/<mce>/<cluster>/<chart>/                      # charts on a hosted cluster
    └── upi/<cluster>/<chart>/                             # charts on a UPI cluster
```

## Key Concepts

### Clusters vs Specs

- **Spec**: A preset for the create form (nodepool shape, preset template inputs, the Day2 addons its clusters should get); every spec fills the one shared `cluster-template.j2`
- **Cluster**: An actual cluster instance, optionally linked to a spec
- **Drift**: A value the cluster's flavor locks that its file does not hold, or an add-on the flavor lists that is not installed (ADR-0036); a different version is reported, not drift (ADR-0025). An edit in Wingman that would break a lock is refused (ADR-0075), so value drift is what changed outside Wingman, or before the cluster joined its flavor. Sync to flavor fixes the values in one MR and, in the same action, opens the missing add-ons' day2 MRs, one per team (ADR-0037)

### Addon Layers

Chart values are merged exactly as the platform's `deployApp.yaml` stacks them:
the chart's own `values.yaml` at the pinned revision, then up to ten team-repo
layers for a hosted cluster (Sig values, OCP-version pin, site, site+env,
fleet default and its env/cluster variants, MCE-wide, cluster-wide, the
cluster's chart folder). The preview shows which layer set each value
(ADR-0021).

### MR Workflow

All changes create Merge Requests instead of direct commits:

1. User initiates change → MR created with `wingman` label (a create's MR is the `provision-cluster` workflow's, without the label)
2. MR appears in Approvals page
3. Different user reviews and approves
4. MR is merged → ArgoCD syncs changes

## Monitoring & Debugging

### Health Checks

- Day1: `GET /healthz` (`/health/live`), `GET /health/ready` (GitLab answered once since the pod started), `GET /metrics`
- Day2: `GET /healthz` (`/health/live`), `GET /health/ready` (GitLab answered once since the pod started), `GET /metrics`

Metrics, alerts and their runbook: `docs/ops/metrics.md`, `docs/ops/runbook.md`.

### Logs

Both services log to stdout. In Kubernetes:

```bash
kubectl logs -n wingman -l app.kubernetes.io/component=day1
kubectl logs -n wingman -l app.kubernetes.io/component=day2
```

A configuration a service refuses (ADR-0009) is logged at start-up, naming the variable, and the pod exits.

## Contributing

### Code Style

- **Python**: type hints everywhere; `ruff`, `ty` (ADR-0008) and `vulture` (unused code) on the strict bar (`scripts/python-packages.sh`)
- **TypeScript**: Use strict mode, prefer interfaces over types
- **Commits**: Conventional Commits (`feat:`, `fix:`, `docs:`, `ci:`, `test:`, `refactor:`), one unit of work each

### Adding a New Feature

1. Backend code goes in its layer (ADR-0001): `domain/`, `application/` (use cases over the ports in
   `ports.py`, day1's `ports/`), `infrastructure/` (adapters and fakes), `api/v1/` (routers); `uv run lint-imports` holds the
   layers. GitLab only through `GitLabPort` (ADR-0002). An external system's code goes in day1's
   `integrations/<system>/`, with the same layers inside. DEVELOPMENT.md walks through a new endpoint.
2. Shared code goes in `packages/wingman-core`
3. Frontend routes go in `app/(app)/` and stay thin; the feature they render goes in `components/<area>/`
   (ADR-0056 says where its state and pure helpers go). Files stay within 500 lines and functions small:
   CI checks both (ADR-0056)
4. Add API types to the section's file in `types/day1/` or `types/day2/`, or to `types/problem.ts`
   (`types/index.ts` re-exports them; import from `@/types`)

### Testing Locally

```bash
scripts/gate.sh python   # file sizes, ruff, ty, vulture, import-linter, pytest, pip-audit, deptry
scripts/gate.sh web      # npm ci, npm audit, lint, typecheck, build
scripts/gate.sh          # everything CI runs, in CI's order
```

## Troubleshooting

### "Insufficient scope" errors

The GitLab access token needs `api` scope. Regenerate it with full API access.

### MR approval fails

1. Check the service account can merge into the target branch of the project
2. Check GitLab project settings don't prevent the approval
3. Check logs for the actual GitLab error response

### Data from GitLab looks stale

Each replica checks where a repo's branch points at most every `DAY1_CACHE_TTL_SECONDS` (30 s)
or `DAY2_CACHE_TTL_SECONDS` (15 s), never over 60 s, and reads the repo again only when it
moved (ADR-0011, ADR-0035); merge requests and history are kept for the same TTL. While someone
used day2 in the last 30 minutes, it checks them again every 45 s itself (ADR-0041); after a quiet
spell, a new chart version (a branch in its chart repo) can take up to 10 minutes to show. Wingman's
own writes clear what they change, and day1's GitLab webhook (`GITLAB_WEBHOOK_SECRET`) clears
what a change made in GitLab directly touched; otherwise wait for the TTL.

### Frontend shows stale data

React Query caches data for 2 minutes. Hard refresh (Ctrl+Shift+R) clears the cache, or wait for `staleTime` to expire.

## License

Copyright (c) 2026 the Authors listed in [LICENSE](LICENSE). All rights reserved.
This repository is visible for viewing only: copying, running, modifying or using it
in any way requires written permission from all of the Authors.
