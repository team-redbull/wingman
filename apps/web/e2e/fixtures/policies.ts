/**
 * Platform policies as day1 answers them (docs/notes/2026-12-18-platform-policies-api.md,
 * ADR-0076): the fixture repo's four, measured on a fleet where one MCE is
 * over its server limit and two clusters still list chrony, and a preview
 * that answers what the document sent would find.
 */

import type { Page, Route } from "@playwright/test";
import type { ClusterDetail, ClusterPolicies, PolicyDocument, PolicyPreview, PolicyStatus } from "../../types";
import { go, injectAdminAuth, json, mockDashboardApis, mockMR } from "./api-handlers";

const doc = (name: string, spec: PolicyDocument["spec"], description?: string): PolicyDocument => ({
  apiVersion: "wingman.io/v1",
  kind: "Policy",
  metadata: { name, ...(description ? { description } : {}) },
  spec,
});

const status = (policy: PolicyDocument, patch: Partial<PolicyStatus> = {}): PolicyStatus => ({
  name: policy.metadata.name,
  kind: policy.spec.limit ? "limit" : "replace",
  summary: "",
  policy,
  last_commit_id: "c0ffee1234567890",
  load_error: null,
  load_problems: [],
  problems: [],
  measured: 0,
  over: [],
  unmeasured: null,
  on_from: [],
  flavors: [],
  defaults: false,
  overdue: false,
  ...patch,
});

export const LARK = "ocp4-prod-lark-site1";
export const HERON = "ocp4-prod-heron-site1";
export const SITE1_A = "ocp4-prod-mce-site1-a";

export const POLICIES: PolicyStatus[] = [
  status(
    doc("chrony-to-ntp", { replace: { machineConfig: { from: "workers-chrony-configuration", to: "worker-ntp-configuration" }, deadline: "2027-03-31" } }, "NTP replaces chrony."),
    {
      on_from: [
        { cluster: LARK, site: "site1", mce: SITE1_A, nodepools: ["prod-lark-site1-dell-r660", "prod-lark-site1-dell-r760"], flavor: null },
        { cluster: HERON, site: "site1", mce: SITE1_A, nodepools: ["prod-heron-site1-dell"], flavor: "agent-standard" },
      ],
      flavors: ["agent-standard"],
      defaults: true,
    }
  ),
  status(doc("generic-network", { replace: { networkConfig: { fromHardware: ["dell", "dell-data", "cisco"], toHardware: "generic" }, deadline: "2026-06-30" } }), {
    on_from: [{ cluster: HERON, site: "site1", mce: SITE1_A, nodepools: ["prod-heron-site1-dell"], flavor: null }],
    overdue: true,
  }),
  status(doc("max-nodes-per-cluster", { limit: { measure: "cluster-nodes", max: 40 } }, "A hosted cluster has at most 40 nodes."), { measured: 16 }),
  status(doc("max-servers-per-mce", { limit: { measure: "mce-servers", max: 20 } }), {
    measured: 8,
    over: [{ name: SITE1_A, site: "site1", mce: SITE1_A, count: 23 }],
  }),
];

/** What a preview of `document` finds on the fixture fleet: lark has 46 nodes, site1-a 23 servers. */
function previewOf(document: PolicyDocument): PolicyPreview {
  const name = document.metadata.name;
  const exists = POLICIES.some((p) => p.name === name);
  const { limit, replace } = document.spec;
  if (limit) {
    const counts = limit.measure === "cluster-nodes" ? [{ name: LARK, site: "site1", mce: SITE1_A, count: 46 }] : [{ name: SITE1_A, site: "site1", mce: SITE1_A, count: 23 }];
    return { ...status(document, { measured: counts.length, over: counts.filter((c) => c.count > limit.max) }), last_commit_id: null, exists };
  }
  const missing = replace?.machineConfig && replace.machineConfig.to === "worker-ntp" ? ["spec.replace.machineConfig.to: 'worker-ntp' is not in mc-files/"] : [];
  return {
    ...status(document, { on_from: POLICIES[0].on_from, flavors: replace?.machineConfig ? ["agent-standard"] : [], problems: missing }),
    last_commit_id: null,
    exists,
  };
}

/** Every write the page sent, as `METHOD path` and its body. */
export type Sent = { method: string; path: string; body: unknown }[];

/** Route the policies API: the list, a preview that answers `previewOf`, and writes that open an MR. */
export async function mockPolicies(page: Page, policies: PolicyStatus[] = POLICIES): Promise<Sent> {
  const sent: Sent = [];
  await page.route(/\/api\/day1\/policies(\/.*)?(\?.*)?$/, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (method === "GET" && url.pathname === "/api/day1/policies") return json(route, policies);
    const body = request.postDataJSON() as PolicyDocument | null;
    if (method === "POST" && url.pathname.endsWith("/preview")) return json(route, previewOf(body as PolicyDocument));
    sent.push({ method, path: `${url.pathname}${url.search}`, body });
    const verb = method === "POST" ? "Create" : method === "PUT" ? "Update" : "Delete";
    const name = body?.metadata.name ?? decodeURIComponent(url.pathname.split("/").pop() ?? "");
    return json(route, mockMR({ iid: 31, repo: "day1", title: `[Wingman/Day1] ${verb} policy ${name}` }), method === "POST" ? 201 : 200);
  });
  return sent;
}

// ── A cluster's page, for what a policy says on it ──────────────────────────

/** Lark's file: two hand-written NodePools, both on chrony, 46 nodes. */
export const LARK_YAML = `owner:
  merkaz: "1234"
  anaf: "56"
  mador: "7"
mastertag: 4.18.22-x86_64
nodepool:
- infraEnvName: dell-r660-site1
  replicas: 40
  configs:
  - name: nm-conf-prod-lark-site1-dell
  - name: workers-chrony-configuration
- infraEnvName: dell-r760-site1
  replicas: 6
  configs:
  - name: workers-chrony-configuration
`;

const pool = (infra: string, replicas: number, configs: string[]) => ({
  name: null, infra_env_name: infra, additional_infra_env_names: [], replicas, allow_deletion: false,
  configs, node_labels: {}, tuning_config: null,
});

export const LARK_DETAIL: ClusterDetail = {
  name: LARK,
  site: "site1",
  mce: SITE1_A,
  yaml: LARK_YAML,
  gitlab_url: "https://gitlab.example.com/gitops-day1/platform-config/-/blob/main/x.yaml",
  path: `sites/site1/mces/${SITE1_A}/hostedClusters/${LARK}.yaml`,
  last_commit_id: "0c904bfafde4c4ed24416190ea224ee25cdcf738",
  metadata: { spec_name: null, spec_version: null, created_by: "alice", created_at: null, site: "site1", mce: SITE1_A, variables: {}, immutable_paths: [], requested_addons: [] },
  values: {
    owner: { merkaz: "1234", anaf: "56", mador: "7" },
    mastertag: "4.18.22-x86_64",
    platform: "agent",
    nodepools: [
      pool("dell-r660-site1", 40, ["nm-conf-prod-lark-site1-dell", "workers-chrony-configuration"]),
      pool("dell-r760-site1", 6, ["workers-chrony-configuration"]),
    ],
    network: { vlan_id: null, dhcp_network: null, segment: null },
    cluster_name: null,
    automation_keys: [],
  },
  hosted_cluster: { cluster_name: "prod-lark-site1", name: "ocp4-prod-lark-site1", namespace: "hcp-prod-lark-site1" },
  naming: { follows_convention: true, env: "prod", short_name: "lark", sequence: null, problems: [] },
  mce_default_mastertag: "4.18.22-x86_64",
  problems: [],
  segments_manager: null,
};

/** Lark against the policies: 46 nodes, over the 40-node limit. */
export const LARK_POLICIES: ClusterPolicies = {
  cluster: LARK,
  nodes: 46,
  limits: [{ policy: "max-nodes-per-cluster", max: 40, over: true }],
};

/** Open lark's page as an admin, with `policies` for its policies read; `routes` registers more, over these. */
export async function openLark(page: Page, policies: ClusterPolicies = LARK_POLICIES, routes?: () => Promise<void>) {
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.route(/\/api\/day1\/clusters\/[^/]+\/status\?/, (r) => json(r, {}, 501));
  await page.route(`**/api/day1/clusters/${LARK}?**`, (r) => json(r, LARK_DETAIL));
  await page.route(`**/api/day1/clusters/${LARK}/drift?**`, (r) => json(r, { cluster: LARK, site: "site1", mce: SITE1_A, state: "not_linked", is_drifted: false, spec_name: null, spec_version: null, current_spec_version: null, value_drift: [], addon_drift: [], version_differences: [], error: null, update: null }));
  await page.route(`**/api/day1/clusters/${LARK}/policies?**`, (r) => json(r, policies));
  await page.route(`**/api/day2/clusters/${LARK}/**`, (r) =>
    json(r, r.request().url().includes("/history") ? [] : { cluster: LARK, mce: SITE1_A, id: `hosted:site1:prod:${SITE1_A}:${LARK}`, kind: "hosted", site: "site1", env: "prod", ocp_version: "4.18.22", installed: [], excluded: [], warnings: [], argocd_note: "" })
  );
  await routes?.();
  await go(page, `/clusters/${LARK}?site=site1&mce=${SITE1_A}`);
}
