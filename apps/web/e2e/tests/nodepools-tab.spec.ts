/**
 * The cluster page's Nodepools tab (ADR-0078, mocked): one tab in place of
 * the Nodes and YAML tabs.
 * - looking: a card per logical nodepool, each zone a block with its size and
 *   its health from live status;
 * - Scale on a zone (ADR-0062): − / + sets a size, the card shows the change
 *   and Scale up or Scale down asks first (the scale-down choice included);
 *   the run shows on its card while every other zone waits;
 * - an admin opens a zone to its nodes;
 * - Edit nodepools: the draft of one merge request, existing sizes fixed;
 * - the YAML view, and old links (`?tab=nodes`, `?tab=yaml`);
 * - a viewer's cards read-only, no nodes read; Scale off: sizes read-only.
 * Invented names only.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import {
  anyQuery, fulfillProblem, go, injectAdminAuth, injectViewerAuth, json, mockClusterNodes, mockDashboardApis, mockNodePool, mockNodes,
} from "../fixtures/api-handlers";
import { clusterTab } from "../fixtures/cluster-page";
import type { ClusterDetail, ClusterLiveStatus, ScaleOptions, ScaleRun, SpecEntry } from "../../types";

const SITE = "site1";
const MCE = "ocp4-prod-mce-site1-a";
const NAME = "ocp4-prod-solr-site1-a";
const ZONES = ["az1", "az2", "az3"];
const POOLS = ZONES.map((z) => `c200-mtl-${z}-primary`);
const REPLICAS = [2, 2, 1];
const READY = [2, 1, 1];

const entry = (zone: string, replicas: number) =>
  `- infraEnvName: c200-mtl-${zone}\n  name: c200-mtl-${zone}-primary\n  replicas: ${replicas}\n  configs:\n  - name: workers-chrony-configuration\n  nodeLabels:\n    topology.kubernetes.io/zone: ${zone}\n`;
const YAML = `owner:\n  merkaz: "1"\nmastertag: 4.18.22-x86_64\nnodepool:\n${ZONES.map((z, i) => entry(z, REPLICAS[i])).join("")}`;

const DETAIL: ClusterDetail = {
  name: NAME,
  site: SITE,
  mce: MCE,
  yaml: YAML,
  gitlab_url: "https://gitlab.example.com/gitops-day1/platform-config/-/blob/main/x.yaml",
  path: `sites/${SITE}/mces/${MCE}/hostedClusters/${NAME}.yaml`,
  last_commit_id: "0c904bfafde4c4ed24416190ea224ee25cdcf738",
  metadata: { spec_name: "solr", spec_version: "1.0.0", created_by: "alice", created_at: null, site: SITE, mce: MCE, variables: {}, immutable_paths: [], requested_addons: [] },
  values: {
    owner: { merkaz: "1" },
    mastertag: "4.18.22-x86_64",
    platform: "agent",
    nodepools: POOLS.map((name, i) => ({
      name, infra_env_name: `c200-mtl-${ZONES[i]}`, additional_infra_env_names: [], replicas: REPLICAS[i], allow_deletion: false,
      configs: ["workers-chrony-configuration"], node_labels: {}, tuning_config: null,
    })),
    network: { vlan_id: null, dhcp_network: null, segment: null },
    cluster_name: null,
    automation_keys: [],
  },
  hosted_cluster: { cluster_name: "prod-solr-site1-a", name: "openshift-prod-solr-site1-a", namespace: "hcp-prod-solr-site1-a" },
  naming: { follows_convention: true, env: "prod", short_name: "solr", sequence: "a", problems: [] },
  mce_default_mastertag: "4.18.22-x86_64",
  problems: [],
  segments_manager: null,
};

const SPEC: SpecEntry = {
  apiVersion: "wingman.io/v1",
  kind: "ClusterSpec",
  metadata: { name: "solr", description: "A logical nodepool", version: "1.0.0", labels: {} },
  spec: {
    day1: { variables: [], structure: { nodepools: [{}] }, locked_paths: [], template: "# template", values: { nodepools: [{ name_suffix: "primary", node_type: "c200-mtl" }] } },
    day2: { addons: [] },
  },
  load_error: null,
  load_problems: [],
  warnings: [],
};

const STATUS: ClusterLiveStatus = {
  cluster_name: "prod-solr-site1-a",
  hosted_cluster: "openshift-prod-solr-site1-a",
  namespace: "hcp-prod-solr-site1-a",
  hc_phase: "Available",
  ocp_version: "4.18.22",
  hc_problems: [],
  node_pools: POOLS.map((name, i) => ({ name, ready_replicas: READY[i], desired_replicas: REPLICAS[i], problems: [], updating: null })),
  error: null,
};

const OPTIONS: ScaleOptions = {
  cluster: NAME,
  mce: MCE,
  flavor: "solr",
  nodepools: POOLS.map((name, i) => ({
    index: i, name, infra_env: `c200-mtl-${ZONES[i]}`, replicas: REPLICAS[i], locked_by: null, locked_replicas: null, unnamed: null, scale_down_policy: null,
  })),
};

const NODES = mockNodes({
  hosted_cluster: "prod-solr-site1-a",
  node_pools: POOLS.map((name, i) =>
    mockNodePool({
      name, wanted: REPLICAS[i], ready: READY[i], agent_selector: `infraenvs.agent-install.openshift.io=c200-mtl-${ZONES[i]}`,
      nodes: mockNodePool({ name }).nodes.slice(0, REPLICAS[i]),
    })
  ),
});
const SERVER = NODES.node_pools[0].nodes[0].server!.name;

const RUNNING: ScaleRun = {
  workflow_id: `update-nodepool-${NAME}`, status: "running", phase: "pending", direction: null, child: null, result: null, error: null, error_type: null,
};
const NOT_LINKED = { cluster: NAME, site: SITE, mce: MCE, state: "not_linked", is_drifted: false, spec_name: null, spec_version: null, current_spec_version: null, value_drift: [], addon_drift: [], version_differences: [], error: null, update: null };
const CHARTS = { cluster: NAME, mce: MCE, id: `hosted:${SITE}:prod:${MCE}:${NAME}`, kind: "hosted", site: SITE, env: "prod", ocp_version: "4.18.22", installed: [], excluded: [], warnings: [], argocd_note: "" };

/** The page, its day1 and day2 reads answered: Scale on unless asked, live status on; what it sent and read. */
async function open(page: Page, { viewer = false, scale = true, tab = "nodepools" }: { viewer?: boolean; scale?: boolean; tab?: string } = {}) {
  const sent = { starts: [] as unknown[], run: null as ScaleRun | null, nodeReads: 0 };
  await injectAdminAuth(page);
  if (viewer) await injectViewerAuth(page);
  await mockDashboardApis(page);
  await page.route(anyQuery(`/api/day1/clusters/${NAME}`), (r) => json(r, viewer ? { ...DETAIL, mce: null } : DETAIL));
  await page.route(anyQuery(`/api/day1/clusters/${NAME}/drift`), (r) => json(r, NOT_LINKED));
  await page.route(anyQuery(`/api/day1/clusters/${NAME}/status`), (r) => json(r, STATUS));
  await page.route(`**/api/day1/clusters/${NAME}/status/stream**`, (r) => r.fulfill({ status: 200, contentType: "text/event-stream", body: "" }));
  await page.route("**/api/day1/specs/solr", (r) => json(r, SPEC));
  await page.route(`**/api/day2/clusters/${NAME}/**`, (r) => json(r, r.request().url().includes("/history") ? [] : CHARTS));
  await mockClusterNodes(page, NAME, (route: Route) => {
    sent.nodeReads += 1;
    return json(route, NODES);
  });
  if (scale) {
    await page.route(anyQuery(`/api/day1/clusters/${NAME}/scale`), (route) => {
      if (route.request().method() === "GET") return json(route, OPTIONS);
      sent.starts.push(route.request().postDataJSON());
      sent.run = RUNNING;
      return json(route, RUNNING, 202);
    });
    await page.route(anyQuery(`/api/day1/clusters/${NAME}/scale-run`), (route) =>
      sent.run ? json(route, sent.run) : fulfillProblem(route, 404, "NOT_FOUND", `cluster '${NAME}' has no update-nodepool run`)
    );
  }
  await go(page, `/clusters/${NAME}?${viewer ? "" : `site=${SITE}&mce=${MCE}&`}tab=${tab}`);
  return sent;
}

const card = (page: Page) => page.getByTestId("nodepools-card-primary");
const zone = (page: Page, i: number) => page.getByTestId(`nodepools-card-primary-zone-${POOLS[i]}`);
const more = (page: Page, i: number) => page.getByRole("button", { name: `One replica more for ${POOLS[i]}`, exact: true });
const fewer = (page: Page, i: number) => page.getByRole("button", { name: `One replica fewer for ${POOLS[i]}`, exact: true });

test.describe("The Nodepools tab (ADR-0078)", () => {
  test("is a card per logical nodepool, each zone with its size and health, Scale on it for an admin", async ({ page }) => {
    await open(page);
    await expect(clusterTab(page, "Nodepools")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("nodepools-view-nodepools")).toHaveAttribute("aria-selected", "true");
    await expect(card(page).getByRole("heading")).toHaveText("primary");
    await expect(page.getByTestId("nodepools-card-primary-nodes")).toHaveText("4/5 ready");
    await expect(zone(page, 1).getByTestId("zone-health")).toHaveText("1/2 ready");
    await expect(zone(page, 1).getByTestId("zone-health")).toHaveAttribute("data-tone", "short");
    await expect(zone(page, 0).getByRole("spinbutton")).toHaveValue("2");
    // Every NodePool is a zone: no sizes or NodePool cards below them, and no draft
    await expect(page.getByTestId("scale-panel")).toHaveCount(0);
    await expect(page.getByTestId(`node-pool-${POOLS[0]}`)).toHaveCount(0);
    await expect(page.getByTestId("nodepools-draft")).toHaveCount(0);
    await expect(clusterTab(page, "Overview")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Nodes", exact: true })).toHaveCount(0);
  });

  test("a zone's + sets a size, Scale up asks first, and the run shows on its card while every other zone waits", async ({ page }) => {
    const sent = await open(page);
    await more(page, 2).click();
    await expect(zone(page, 2)).toHaveAttribute("data-state", "changed");
    const pending = card(page).getByTestId("scale-pending");
    await expect(pending.getByTestId("scale-change-subject")).toHaveText("c200-mtl · az3");
    await expect(pending.getByTestId("scale-change")).toHaveText("Replicas 1 → 2 (+1)");
    await pending.getByTestId("scale-start").click();
    const dialog = page.getByTestId("scale-confirm");
    await expect(dialog).toHaveAttribute("data-direction", "up");
    await expect(dialog.getByRole("heading")).toHaveText(`Scale up ${POOLS[2]}?`);
    await dialog.getByTestId("scale-confirm-yes").click();
    await expect.poll(() => sent.starts).toEqual([{ nodepool: POOLS[2], replicas: 2 }]);

    await expect(card(page).getByTestId("scale-run")).toBeVisible();
    await expect(zone(page, 2)).toHaveAttribute("data-state", "running");
    await expect(zone(page, 0)).toHaveAttribute("data-state", "waiting");
    await expect(zone(page, 1)).toHaveAttribute("data-state", "waiting");
    await expect(page.getByTestId("scale-busy-reason")).toContainText("one at a time");
    await expect(page.getByTestId("scale-stepper")).toHaveCount(0);
  });

  test("a zone's − asks the same scale-down questions as before: which servers leave", async ({ page }) => {
    const sent = await open(page);
    await fewer(page, 0).click();
    await card(page).getByTestId("scale-start").click();
    const dialog = page.getByTestId("scale-confirm");
    await expect(dialog).toHaveAttribute("data-direction", "down");
    await expect(dialog.getByTestId("scale-leave-choice")).toBeVisible();
    await expect(dialog.getByTestId("scale-leave-servers")).toBeVisible();
    await dialog.getByTestId("scale-confirm-cancel").click();
    await expect(dialog).toHaveCount(0);
    expect(sent.starts).toEqual([]);
    await card(page).getByTestId("scale-cancel").click();
    await expect(card(page).getByTestId("scale-pending")).toHaveCount(0);
  });

  test("an admin opens a zone to its nodes", async ({ page }) => {
    await open(page);
    const toggle = zone(page, 0).getByRole("button", { name: `Nodes of ${POOLS[0]}` });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const nodes = page.getByTestId(`nodepools-card-primary-nodes-${POOLS[0]}`);
    await expect(nodes.getByTestId(`node-pool-${POOLS[0]}`)).toBeVisible();
    await expect(nodes.getByRole("link", { name: `${SERVER}, its server-scan page (opens in a new tab)` })).toBeVisible();
    await toggle.click();
    await expect(nodes).toHaveCount(0);
  });

  test("Edit nodepools is a draft for one merge request: existing sizes fixed, Scale outside it", async ({ page }) => {
    await open(page);
    await page.getByTestId("nodepools-edit").click();
    const draft = page.getByTestId("nodepools-draft");
    await expect(draft).toBeVisible();
    await expect(draft.getByTestId("edit-draft")).toHaveAccessibleName("Draft");
    const existing = draft.getByTestId(`edit-pool-primary-row-${POOLS[0]}`);
    await expect(existing).toHaveAttribute("data-by-scale", "");
    await expect(existing.getByRole("spinbutton")).toHaveCount(0);
    await expect(page.getByTestId("nodepools-board")).toHaveCount(0);
    await page.getByRole("button", { name: /^Cancel/ }).click();
    await expect(page.getByTestId("nodepools-board")).toBeVisible();
    await expect(zone(page, 0).getByRole("spinbutton")).toHaveValue("2");
  });

  test("its YAML view is the file, and an old ?tab=yaml opens it; an old ?tab=nodes opens its nodepools", async ({ page }) => {
    await open(page, { tab: "yaml" });
    await expect(clusterTab(page, "Nodepools")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("nodepools-view-yaml")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("nodepools-yaml")).toContainText("mastertag: 4.18.22-x86_64");
    await page.getByTestId("nodepools-view-nodepools").click();
    await expect(card(page)).toBeVisible();

    await go(page, `/clusters/${NAME}?site=${SITE}&mce=${MCE}&tab=nodes`);
    await expect(clusterTab(page, "Nodepools")).toHaveAttribute("aria-selected", "true");
    await expect(card(page)).toBeVisible();
  });

  test("a viewer sees the cards read-only: sizes and health, no stepper, no nodes and no edit", async ({ page }) => {
    const sent = await open(page, { viewer: true });
    await expect(card(page)).toBeVisible();
    await expect(zone(page, 1).getByTestId("zone-health")).toHaveText("1/2 ready");
    await expect(zone(page, 0).getByTestId(`nodepools-card-primary-zone-${POOLS[0]}-size-value`)).toHaveText("2");
    await expect(page.getByTestId("scale-stepper")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Nodes of / })).toHaveCount(0);
    await expect(page.getByTestId("nodepools-edit")).toHaveCount(0);
    await page.waitForTimeout(1_000);
    expect(sent.nodeReads).toBe(0);
    await expect(page.getByText(SERVER)).toHaveCount(0);
  });

  test("with Scale off (501) the sizes show read-only", async ({ page }) => {
    await open(page, { scale: false });
    await expect(card(page)).toBeVisible();
    await expect(zone(page, 2).getByTestId(`nodepools-card-primary-zone-${POOLS[2]}-size-value`)).toHaveText("1");
    await expect(page.getByTestId("scale-stepper")).toHaveCount(0);
  });
});
