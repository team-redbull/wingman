# Metrics

Every Wingman service exports Prometheus metrics at `GET /metrics` on its own
port (day1 `8001`, day2 `8002`). The path is outside `/api`, and the web app's
nginx proxies only `/api/*`, so `/metrics` is reachable from inside the
cluster (ServiceMonitor) and never through the public Route.

**Names and labels are a contract.** Dashboards and alerts are written against
them; renaming one breaks them silently. `tests/unit/observability/test_metrics_catalogue.py`
fails when this table and the code disagree.

## Label rules

- Every label value comes from a fixed set (a `StrEnum` in
  `wingman_core.observability.metrics`). Anything else is recorded as `other`.
- Never a label: cluster, team, user, MR number, file path, raw URL path. Each
  would create one series per value, without bound. Request metrics use the
  **route template** (`/api/day1/clusters/{name}`), and `<unmatched>` for
  requests no route matched.
- Series an alert depends on are created at zero on start-up, so "no failures
  yet" reads as `0`, not as a missing series. So is every value of the
  rollout counters' one label.

## Catalogue

| Metric | Type | Labels | Meaning |
|---|---|---|---|
| `wingman_build_info` | gauge | `component`, `version`, `commit` | Always 1; which build is running. `component` is `day1` or `day2` (not `service`: Prometheus adds that as a target label). Version skew shows here. |
| `wingman_http_requests_total` | counter | `method`, `route`, `status_class` | HTTP requests served. `status_class` is `2xx`..`5xx`. |
| `wingman_http_request_duration_seconds` | histogram | `method`, `route` | Time to serve a request. |
| `wingman_dependency_requests_total` | counter | `dependency`, `operation`, `outcome` | Calls to an external system. `dependency` is `gitlab`, `kubernetes` (an MCE hub's API), `openshift_oauth`, `day1` (the day1 service, from day2), `day2` (the day2 service, from day1), `server_scan`, `workflows` (the workflows orchestrator) or `segments_manager`; `operation` is a GitLabPort method, or one of the fixed operations below; `outcome` is `ok`, `not_found`, `already_exists`, `conflict`, `not_mergeable`, `denied`, `rejected`, `unavailable`, `ambiguous` or `error`. |
| `wingman_dependency_request_duration_seconds` | histogram | `dependency`, `operation` | Time spent in a call, retries included. |
| `wingman_placement_decisions_total` | counter | `decision` | day1 only: creates checked against MCE placement (ADR-0050). `decision` is `picked` (Wingman's pick), `override` (an admin chose another MCE that passes every check, with a reason) or `refused` (the MCE failed a check, an override had no reason, or the form's pick was stale). Previews are not counted. |
| `wingman_rollout_runs_total` | counter | `trigger` | Flavor rollout runs (day1, ADR-0044), by what started them: `merge` (Wingman merged the flavor's MR), `webhook` (the specs project's webhook), `reconcile` (an admin pressed Reconcile) or `read` (the rollout status was read with work pending). Every value exists at zero from start-up; day2 exports them at zero. |
| `wingman_rollout_merge_requests_total` | counter | `outcome` | What flavor rollouts (day1) did with each cluster's merge request: `opened`, `recovered` (an MR opened for a branch an earlier run left without one), `superseded` (an open MR to an older version was closed for the new one), `failed` (GitLab refused the write), `unconfirmed` (GitLab did not confirm the write, ADR-0006; the next run checks the branch and MR) or `not_sent` (not started because GitLab stopped answering in that run). Every value exists at zero from start-up; day2 exports them at zero. Never a cluster, flavor or version label. |
| `wingman_network_import_ok` | gauge | `source_network` | day1's import of another network (ADR-0081): 1 while its last import succeeded, 0 after a read error or a refused export (the copy held stays). `source_network` is one of `NETWORK_IMPORTS`, so bounded. Each day1 replica imports on its own. |
| `wingman_network_import_clusters` | gauge | `source_network` | Clusters in the copy held of that network; 0 before the first import. |
| `wingman_network_import_last_success_timestamp_seconds` | gauge | `source_network` | When its import last succeeded, Unix seconds; 0 before the first, so a network never imported since start-up alerts too (`WingmanNetworkImportStale`). |
| `wingman_network_import_generated_timestamp_seconds` | gauge | `source_network` | When the other network built the copy held, by its own clock, Unix seconds; 0 before the first. Its age says how far behind the bridge is. |
| `wingman_keep_warm_rounds_total` | counter | `outcome` | day2's keep-warm rounds (ADR-0041's 2026-12-11 amendment): every 45 s while someone made a logged-in day2 request in the last 30 minutes, the reads every page starts from are made again. `outcome` is `ok` or `failed` (a read failed; the next round waits longer, up to six minutes). Both values exist at zero from start-up; day1 exports them at zero. No round while nobody uses day2, so a flat counter is not an outage. |

Operations of the other dependencies (day1):

| `dependency` | `operation` |
|---|---|
| `kubernetes` | `get_hosted_cluster`, `list_node_pools`, `list_infra_envs`, `list_machines`, `list_machine_sets`, `list_agent_machines`, `list_agents`, `list_nodes`, `list_pods` |
| `openshift_oauth` | `discover`, `exchange_code`, `get_user` |
| `day2` | `list_installed_addons`, `list_open_installs`, `install_addons` |
| `server_scan` | `list_server_rows`, `get_server`, `list_manager_servers` |
| `workflows` | `list_runs`, `get_run`, `start_uninstall`, `start_provision`, `upgrade_targets`, `start_upgrade`, `decide_upgrade`, `start_add_server`, `start_update_nodepool`, `start_create_upi_cluster`, `start_add_server_to_upi` |
| `segments_manager` | `get_segment` |

day2 calls one system beside GitLab: the day1 service (`dependency="day1"`), with two
`operation`s: `flavor_addons`, what a hosted cluster's flavor lists, read before an add-on is
removed from it (ADR-0075, point 9); and `freezes`, the change freezes, read before each
commit, approval and merge (ADR-0079).

The Segments and Server Scan areas' values are retired with their areas
(removed in 3.52.1, ADR-0066):
`server_scan` `list_sites`, `enable_maintenance`, `disable_maintenance`,
`get_server_record`, `get_vm_host`, `list_server_events`, `list_events`,
`list_event_actors`, `get_skill`, `download_skill`,
`get_architecture_diagram`, `list_confs`, `list_classification_rules`,
`list_health_policies`, `list_jobs`, `get_job_logs`, `run_job` and
`refresh_server`, and `segments_manager` `list_sites`, `get_stats`,
`list_segments` and `refresh_segments`. No series carries them any more; a
dashboard or alert that reads one reads nothing.

## The dashboard

`deploy/helm/wingman/dashboards/wingman.json` (uid `wingman`), shipped as a
ConfigMap for Grafana's sidecar with `monitoring.grafanaDashboard.enabled`,
or imported by hand. It reads only this catalogue and `up`, so it works on
OpenShift user-workload monitoring through Thanos Querier's tenancy port
(one namespace). Variables: `datasource`; `job`, Wingman's services (from
`wingman_build_info`); `dependency`, the external systems the External
systems row shows (default All). Every panel's description says what it
means and what to do when it is bad; a metric with no series yet reads `0`,
`None` or No data, never an error. `tests/repo/test_observability_contract.py`
checks every name, label and label value it reads against the code.

| Row | What it shows |
|---|---|
| Overview | Targets up; the running builds (component, version, short commit); GitLab token rejected (10m) and ambiguous writes (30m), the alerts' counts. Over the dashboard's range: MRs opened, MRs merged, approvals (GitLab `ok` calls of `create_merge_request`, `merge_merge_request`, `approve_merge_request`), workflow runs started (`workflows` `start_*`); systems failing (each `dependency` with `unavailable` or `error` calls in the last 10m, or None) |
| Activity | Per hour: MRs opened, approved, merged and closed; workflow starts by operation; flavor rollout runs by `trigger`; rollout MRs by `outcome`; MCE placement decisions by `decision` |
| API | Requests per second and p95 by route, the 5xx ratio (over 10m, as `WingmanHighServerErrorRate`), responses by status class; tables of the 10 slowest routes by p95 over the range (status streams left out) and of the routes that answered 5xx, with their share |
| External systems | Calls per second, outcomes, p95 and the unavailable + error ratio by `dependency`; a table of each system's calls, ok share, failure share and p95 over the last 15m |
| GitLab | Calls per second, outcomes and p95 by operation, the unavailable ratio (over 10m, as `WingmanGitLabUnavailable`); write safety: `conflict`, `not_mergeable`, `ambiguous` and `denied` by operation per 15 minutes |

Counts over a range come from `increase()`: a series created at its first
call (every dependency's but GitLab's `ok`, `denied`, `unavailable` and
`ambiguous`, which exist from start-up) misses that first call after a
restart, so the workflow and server-scan counts can read one low per pod
start. Time-series legends list only the series with something to show.

## Reading the GitLab outcomes

- `denied` means GitLab refused **Wingman's own token**: an expired or revoked
  token, or a missing project membership. Every user is affected; fix the
  deployment's `GITLAB_TOKEN`.
- `unavailable` means GitLab was unreachable or answered 5xx on a read, after
  retries. Nothing was written.
- `ambiguous` means a write was sent but its result is unknown (a timeout or a
  5xx after sending). Writes are never retried (ADR-0006). Someone must check
  whether the commit or merge happened before trying again.
- The readiness probe adds GitLab calls only until a pod's first pass
  (`get_project`, and day2's `list_group_projects`; ADR-0054). After that,
  every GitLab call is a request's, a rollout's, a warm-up's, a cache
  refresh's or a day2 keep-warm round's (`list_group_projects`,
  `access_level`, `get_branch`, `get_project` and `list_branches` every 45 s,
  and `read_archive` for a repo that moved, only while someone used day2 in
  the last 30 minutes): an idle Wingman makes none, so no GitLab traffic is
  not an outage.

## Reading placement

- `kubernetes` `list_nodes` and `list_pods` are MCE placement's reads of a
  hub's own nodes and pods (ADR-0050), one per page of 500. `denied` means
  the MCE token may not list them: that MCE is never picked until the grant
  in the chart README is applied (the upgrade guide has the steps).
  `list_agents` also counts the servers check's reads of the needed
  InfraEnvs' Agents, one per page, and Inventory Management's reads of the
  used Agents herzi retires (one list per used-Agent key, since 3.55.0).
- `wingman_placement_decisions_total`: a rising `override` is admins
  disagreeing with the rule; a rising `refused` is people choosing MCEs that
  fail a check, or forms left open while the counts moved.

## Reading the server-scan, workflows and segments-manager outcomes

- `server_scan` `denied` means server-scan refused **Wingman's viewer token**
  (`SERVER_SCAN_TOKEN`); `unavailable` means it could not be reached or
  answered with an error. The nodes are still listed, without their servers,
  and the answer's `server_scan_error` says why; an uninstall answers 502.
- `server_scan` `list_server_rows` is the fleet's rows: the Nodes tab,
  placement and Inventory Management read them from one cache entry, at most
  once per replica per `DAY1_CACHE_TTL_SECONDS` however many pages poll, each
  a `304` from server-scan while nothing changed. `get_server` is the
  uninstall's fresh check of a server's cluster. `list_manager_servers` is
  one page of a KV cluster's VMs, server-scan's server list filtered by its
  collector's manager id (two ids per KV cluster, at most ten pages each;
  ADR-0074), kept per id for the same TTL while a KV cluster's Nodes tab is
  open.
- `workflows` `start_uninstall` `ambiguous` means an uninstall start was sent
  and its answer was lost (ADR-0006, ADR-0038). It is never retried: look at
  the node's uninstall run before starting it again. `conflict` is the
  orchestrator's "already uninstalling"; `rejected` is a body it refused.
- `workflows` `start_provision` is a create: every create starts the
  provision-cluster workflow (ADR-0042). `ambiguous`: sent, answer
  lost; look at the cluster's provision run before creating it again.
  `conflict`: a run for the cluster is already going. `rejected`: the
  orchestrator refused the name or the file (its 422).
- `workflows` `upgrade_targets`, `start_upgrade` and `decide_upgrade` are a
  cluster's upgrade through the upgrade-cluster workflow (`DAY1_UPGRADES`,
  ADR-0055). The targets read waits for a short run, up to
  `WORKFLOWS_TARGETS_TIMEOUT_SECONDS`: a slow one is the orchestrator's
  wait, and `unavailable` includes its 504 (no limb answered). `not_found`:
  the workflow's day1 has no such file, or no running run takes the
  decision; `rejected`: the file or the rules cannot be used, or a body the
  orchestrator refused. `decide_upgrade` counts every decision and agent
  proposal, with no decision label: `conflict` is the run's validator
  refusing one (the person sees its words), `ambiguous` a decision sent
  whose answer was lost (it may have landed; never retried). `start_upgrade`
  `conflict`: the cluster already has an open run.
- `workflows` `start_add_server` is an admin adding servers to an MCE's
  InfraEnv pool from Inventory Management (`DAY1_ADD_SERVERS`, ADR-0057).
  `ambiguous`: sent, answer lost; some runs may have started, so look at the
  pool's runs before asking again (never retried: a pool draw sent twice
  installs twice). `conflict`: a named server already installing, or every
  slot of the pool busy. `rejected`: a body the orchestrator refused (its
  422). Inventory's run list is `list_runs` and `get_run` (the 20 newest
  runs, each kept 10 seconds).
- `workflows` `start_create_upi_cluster` is an admin creating an MCE from
  Customer MCEs (`DAY1_CREATE_MCES`), and `start_add_server_to_upi` one adding
  servers to an MCE or a seed as nodes of it (`DAY1_ADD_MCE_NODES`; one
  request, however many servers), ADR-0082. `conflict`: a run of that MCE, or
  of the one server named, is going (the orchestrator's 409). `rejected`: a request the orchestrator refused
  (its 422). `ambiguous`: sent, answer lost; look at the runs before asking
  again (never retried: a create builds VMs). `unavailable`: nothing started,
  because the orchestrator could not be reached, failed, or has no such
  workflow yet (its 404 for a path it has no route for). Their run list is
  `list_runs`, once per workflow, and `get_run` (the 20 newest runs, each
  kept 10 seconds). No MCE, site or server in the labels.
- `workflows` `start_update_nodepool` is an admin scaling a cluster's
  NodePools from its Nodes tab, one NodePool a run, through
  the update-nodepool workflow (`DAY1_SCALE_NODEPOOLS`, ADR-0062); a
  restore of a flavor's locked replicas after a sync is one too. `conflict`:
  a run of that cluster is going, or an upgrade-cluster run of it (the
  orchestrator's 409, shown in its words). `rejected`: a body the
  orchestrator refused (its 422). `ambiguous`: sent, answer lost; look at the
  cluster's scale run before asking again (never retried). `unavailable`:
  nothing started, because the orchestrator could not be reached, failed,
  or has no update-nodepool deployed yet (its 404 for a path it has no
  route for, ADR-0062's 2026-11-19 amendment). Reading the run
  is `get_run`, twice while its scale-up or scale-down child runs (the
  child's phase is read by its id). No cluster and no NodePool in the labels.
- `segments_manager` `get_segment` is one cluster's segment, read for its
  EPG (ADR-0039). A segment segments-manager does not have is `ok`: that is
  an answer, shown as a warning. `unavailable` means it could not be reached
  or answered with an error; the cluster's VLAN and segment are still shown
  (they are the file's), and the answer's `ledger_error` says why.
