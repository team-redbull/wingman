/**
 * Another network's imported copy (ADR-0081): the networks board this
 * Wingman answers, and network2's mirrored reads under
 * `/api/day1/networks/network2/…`, in the local routes' shapes, typed so a
 * shape change fails `tsc`.
 */

import type { Page, Route } from "@playwright/test";
import { anyQuery, json } from "./api-handlers";
import type { ClusterDetail, ClusterDrift, ClusterLiveStatus, ClusterStatus, FreezeBoard, Mce, NetworkBoard, NetworkImport } from "../../types";
import type { DestinationCharts } from "../../types/day2";

const NETWORK2 = "network2";
const BASE = `/api/day1/networks/${NETWORK2}`;
export const MCE = "ocp4-prod-mce-site3-a";
export const SEED = "ocp4-prod-seed-site3-az1-a";

/** network2's import, synced four minutes before the page's clock (the tests pin it). */
export function networkImport(overrides: Partial<NetworkImport> = {}): NetworkImport {
  return {
    network: NETWORK2, imported: true, ok: true, stale: false, error: null,
    last_run_at: "2026-12-21T09:56:00Z", last_success_at: "2026-12-21T09:56:00Z", generated_at: "2026-12-21T09:55:30Z",
    clusters: 2, flavors: 1, policies: 0, ...overrides,
  };
}

export const board = (imports: NetworkImport[] = [networkImport()]): NetworkBoard => ({ network: "network1", imports });

/** `GET /api/day1/networks`: `answer` each time it is read. */
export async function mockNetworks(page: Page, answer: () => NetworkBoard = () => board()) {
  await page.route("**/api/day1/networks", (route: Route) => json(route, answer()));
}

function cluster(name: string): ClusterStatus {
  const short = name.replace(/^ocp4-/, "");
  return {
    name, site: "site3", mce: MCE, kind: "tenant", phase: "Unknown", spec_name: null, spec_version: null,
    created_by: "nora", created_at: "2026-12-01T10:00:00+00:00", mastertag: "4.18.22-x86_64",
    path: `sites/site3/mces/${MCE}/hostedClusters/${name}.yaml`,
    hosted_cluster: { cluster_name: short, name: short, namespace: `hcp-${short}` },
    naming: { follows_convention: true, env: "prod", short_name: short.split("-")[1] ?? short, sequence: null, problems: [] },
    owner: {}, problems: [], upgrade_available: null,
  };
}

export const HERON = "ocp4-prod-heron-site3";
/** network2's clusters: none has a name network1's fixtures use. */
export const N2_CLUSTERS = [cluster(HERON), cluster("ocp4-prod-ibis-site3")];
export const KV = "ocp4-prod-kv-site3-az1-a";
const N2_KV: ClusterStatus = {
  ...cluster(KV), mce: SEED, kind: "kv", path: `sites/site3/mces/${SEED}/hostedClusters/${KV}.yaml`,
  naming: { follows_convention: true, env: "prod", short_name: "kv", sequence: "a", zone: "az1", problems: [] },
  kv: { workers: 12, max_workers: 40, zone_problems: [] },
};

/** network2's Customer MCE and its az1 seed. */
const N2_MCES: Mce[] = [
  {
    name: MCE, site: "site3", kind: "mce", env: "prod", letter: "a", zone: null, follows_convention: true, naming_problems: [],
    default_mastertag: "4.18.22-x86_64", hub_version: "4.18.30-x86_64", cluster_count: 2, stray_files: [], problems: [],
  },
  {
    name: SEED, site: "site3", kind: "seed", env: "prod", letter: "a", zone: "az1", follows_convention: true, naming_problems: [],
    default_mastertag: null, hub_version: "4.18.30-x86_64", cluster_count: 1, stray_files: [], problems: [],
  },
];

const HERON_YAML = `owner:
  merkaz: "4321"
mastertag: 4.18.22-x86_64
nodepool:
  - infraEnvName: dell-r660-site3
    replicas: 3
`;

const HERON_DETAIL: ClusterDetail = {
  name: HERON, site: "site3", mce: MCE, yaml: HERON_YAML,
  // The other network's GitLab is not reachable from here: no link (ADR-0081)
  gitlab_url: "",
  path: `sites/site3/mces/${MCE}/hostedClusters/${HERON}.yaml`,
  last_commit_id: "5d2a9c1e0b7f4a3d8c6e2f1a0b9c8d7e6f5a4b3c",
  metadata: { spec_name: null, spec_version: null, created_by: "nora", created_at: null, site: "site3", mce: MCE, variables: {}, immutable_paths: [], requested_addons: [] },
  values: {
    owner: { merkaz: "4321" }, mastertag: "4.18.22-x86_64", platform: "agent",
    nodepools: [{ name: null, infra_env_name: "dell-r660-site3", additional_infra_env_names: [], replicas: 3, allow_deletion: false, configs: [], node_labels: {}, tuning_config: null }],
    network: { vlan_id: null, dhcp_network: null, segment: null }, cluster_name: null, automation_keys: [],
  },
  hosted_cluster: { cluster_name: "prod-heron-site3", name: "prod-heron-site3", namespace: "hcp-prod-heron-site3" },
  naming: { follows_convention: true, env: "prod", short_name: "heron", sequence: null, problems: [] },
  mce_default_mastertag: "4.18.22-x86_64",
  problems: [],
  segments_manager: null,
};

const HERON_DRIFT: ClusterDrift = {
  cluster: HERON, site: "site3", mce: MCE, state: "not_linked", is_drifted: false, spec_name: null, spec_version: null,
  current_spec_version: null, value_drift: [], addon_drift: [], version_differences: [], error: null, update: null,
};

const HERON_CHARTS: DestinationCharts = {
  cluster: HERON, mce: MCE, id: `hosted:site3:prod:${MCE}:${HERON}`, kind: "hosted", site: "site3", env: "prod",
  ocp_version: "4.18.22", installed: [], excluded: [], warnings: [], argocd_note: "",
};

/** heron as its own network read it for the copy: etcd degraded, one NodePool a node short. */
const HERON_STATUS: ClusterLiveStatus = {
  cluster_name: HERON, hosted_cluster: HERON, namespace: "hcp-prod-heron-site3", hc_phase: null, ocp_version: "4.18.22",
  hc_problems: ["Degraded=True reason=EtcdDegraded msg=2 of 3 etcd members are healthy"],
  node_pools: [{ name: "dell-r660-site3", ready_replicas: 2, desired_replicas: 3, problems: ["AllMachinesReady=False msg=1 of 3 machines is not ready"], updating: null }],
  error: null,
};

const IBIS_STATUS: ClusterLiveStatus = {
  ...HERON_STATUS, cluster_name: "ocp4-prod-ibis-site3", hosted_cluster: "ocp4-prod-ibis-site3", hc_problems: [],
  node_pools: [{ name: "dell-r660-site3", ready_replicas: 3, desired_replicas: 3, problems: [], updating: null }],
};

const KV_STATUS: ClusterLiveStatus = {
  ...IBIS_STATUS, cluster_name: KV, hosted_cluster: KV, namespace: "hcp-prod-kv-site3-az1-a",
  node_pools: [{ name: "c200-mtl-az1", ready_replicas: 11, desired_replicas: 12, problems: [], updating: null }],
};

const NO_FREEZE: FreezeBoard = { now: "2026-12-21T10:00:00Z", freezes: [], pending: null };

/** network2's mirrored reads: its clusters and their live status, heron's page, its MCEs, no flavor, policy or freeze. */
export async function mockNetwork2(page: Page) {
  const at = (path: string) => new RegExp(`${BASE}${path}(\\?.*)?$`);
  await page.route(at("/clusters"), (route: Route) => json(route, [...N2_CLUSTERS, N2_KV]));
  await page.route(at("/mces"), (route: Route) => json(route, N2_MCES));
  await page.route(at("/clusters/drift-summary"), (route: Route) => json(route, []));
  await page.route(at("/clusters/bulk-status"), (route: Route) =>
    json(route, { [HERON]: HERON_STATUS, [IBIS_STATUS.cluster_name]: IBIS_STATUS, [KV]: KV_STATUS })
  );
  await page.route(at(`/clusters/${HERON}/status`), (route: Route) => json(route, HERON_STATUS));
  await page.route(anyQuery(`${BASE}/clusters/${HERON}`), (route: Route) => json(route, HERON_DETAIL));
  await page.route(at(`/clusters/${HERON}/drift`), (route: Route) => json(route, HERON_DRIFT));
  await page.route(at(`/clusters/${HERON}/network`), (route: Route) =>
    json(route, { vlan_id: null, segment: null, epg: null, ledger: null, problems: [], ledger_error: null })
  );
  await page.route(at(`/day2/clusters/${HERON}/addons`), (route: Route) => json(route, HERON_CHARTS));
  await page.route(at("/specs"), (route: Route) => json(route, []));
  await page.route(at("/policies"), (route: Route) => json(route, []));
  await page.route(at("/freezes"), (route: Route) => json(route, NO_FREEZE));
}
