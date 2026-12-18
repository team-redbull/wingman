/**
 * The VMs a KV cluster runs, on its Nodes tab (mocked; ADR-0074). Below its
 * own nodes, a KV cluster lists the tenants' VMs create-vm made on it, as
 * server-scan's collector for it lists them: by Customer MCE, each tenant
 * cluster's (opening its Wingman page when day1 knows it), the VMs available in the MCE's inventory,
 * then the VMs not installed yet; each VM opens in server-scan, with its size,
 * health and, once server-scan's list carries it, its KV node. It needs
 * server-scan only (the MCE may be unread), and says so when server-scan is not
 * configured. A tenant's cluster has no such section, and a viewer never asks.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import { anyQuery, fulfillProblem, go, injectAdminAuth, injectViewerAuth, json, mockDashboardApis } from "../fixtures/api-handlers";
import { KV_CLUSTER, SEED } from "../fixtures/overview";
import { DETAIL, MCE, notDrifted } from "../fixtures/scale";
import { clusterTab, openNodepoolsTab } from "../fixtures/cluster-page";
import type { ClusterDetail, DestinationCharts, KvClusterVms, KvVm } from "@/types";

const KV = KV_CLUSTER.name;
const PREP = "ocp4-prep-mce-site1-a";
const HERON = "ocp4-prod-heron-site1";
const NODE = "ocp-dell-r760-site1-64c-512gb-dlfake0901";

const KV_DETAIL: ClusterDetail = {
  ...DETAIL,
  name: KV, mce: SEED, kind: "kv",
  path: `sites/site1/mces/${SEED}/hostedClusters/${KV}.yaml`,
  metadata: { ...DETAIL.metadata, mce: SEED },
  hosted_cluster: { cluster_name: "prod-kv-site1-az1-a", name: KV, namespace: "hcp-prod-kv-site1-az1-a" },
  naming: KV_CLUSTER.naming,
};

function vm(name: string, cpus: number, extra: Partial<KvVm> = {}): KvVm {
  return {
    id: `srv_${name.slice(-8)}`, name, url: `http://server-scan.example/servers/srv_${name.slice(-8)}`,
    place: "in_cluster", state: "INSTALLED", cluster: null, cluster_ref: null, mce: MCE,
    size: { flavor: "c200", size: `kv${cpus}`, cpus, memory_gib: cpus * 7.5 },
    health: "HEALTHY", maintenance: false, stale: false, reachable: true, contested: false, contested_with: null,
    node: null, last_seen_at: "2026-12-04T08:00:00Z",
    ...extra,
  };
}

const IN_HERON = vm("ocp-c200-kv32-site1-k7q2m9xd", 32, {
  cluster: HERON, cluster_ref: { name: HERON, site: "site1", mce: MCE }, node: NODE,
});
const IN_GONE = vm("ocp-c200-kv8-site1-g0ne0001", 8, { cluster: "ocp4-prod-gone-site1", health: "WARNING" });
// server-scan names this one by its bare clusterName; Wingman shows its file's name
const IN_EYAL = vm("ocp-c200-kv8-site1-ey4l0001", 8, {
  mce: PREP, cluster: "prep-eyal-site1", cluster_ref: { name: "ocp4-prep-eyal-site1", site: "site1", mce: PREP }, maintenance: true,
});
const SPARE = vm("ocp-c200-kv16-site1-sp4r0001", 16, { place: "spare", state: "INSTALLED_TO_INVENTORY" });
const NEW = vm("ocp-c200-kv8-site1-n3w00001", 8, { place: "not_installed", state: "AVAILABLE", mce: null });

const VMS: KvClusterVms = {
  cluster: KV, hosted_cluster: KV,
  manager_ids: [`mgr_kubevirt_${KV}`, "mgr_kubevirt_prod-kv-site1-az1-a"],
  matched: [`mgr_kubevirt_${KV}`],
  limit: 2000, truncated: false,
  counts: {
    total: 5, in_clusters: 3, spares: 1, not_installed: 1, clusters: 3, mces: 2,
    by_mce: [
      { mce: MCE, in_clusters: 2, spares: 1, clusters: 2 },
      { mce: PREP, in_clusters: 1, spares: 0, clusters: 1 },
    ],
    by_cluster: [
      { cluster: HERON, mce: MCE, vms: 1 },
      { cluster: "ocp4-prod-gone-site1", mce: MCE, vms: 1 },
      { cluster: "prep-eyal-site1", mce: PREP, vms: 1 },
    ],
  },
  vms: [IN_HERON, IN_GONE, IN_EYAL, SPARE, NEW],
};

const charts = (cluster: string, mce: string): DestinationCharts => ({
  cluster, mce, id: `hosted:site1:prod:${mce}:${cluster}`, kind: "hosted", site: "site1", env: "prod",
  ocp_version: "4.18.22", installed: [], excluded: [], warnings: [], argocd_note: "",
});

type Answer = KvClusterVms | ((route: Route) => Promise<void> | void);

/**
 * Sign in (as a viewer if asked) and open `detail`'s page with `vms` as the
 * VMs read; live status and the MCE are off (the nodes say so). Every VMs
 * read the page sends is kept.
 */
async function openCluster(page: Page, detail: ClusterDetail, vms: Answer = VMS, { viewer = false } = {}) {
  const reads: string[] = [];
  await injectAdminAuth(page);
  if (viewer) await injectViewerAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/clusters/bulk-status", (r) => fulfillProblem(r, 501, "FEATURE_DISABLED", "Live cluster status is disabled."));
  await page.route(/\/api\/day1\/clusters\/[^/]+\/status\?/, (r) => fulfillProblem(r, 501, "FEATURE_DISABLED", "Live cluster status is disabled."));
  await page.route(anyQuery(`/api/day1/clusters/${detail.name}`), (r) => json(r, detail));
  await page.route(anyQuery(`/api/day1/clusters/${detail.name}/drift`), (r) => json(r, { ...notDrifted, cluster: detail.name, mce: detail.mce }));
  await page.route(anyQuery(`/api/day2/clusters/${detail.name}/history`), (r) => json(r, []));
  await page.route(anyQuery(`/api/day2/clusters/${detail.name}/addons`), (r) => json(r, charts(detail.name, detail.mce ?? "")));
  await page.route("**/api/day2/addons", (r) => json(r, []));
  await page.route(/\/api\/day1\/clusters\/[^/]+\/kv-vms(\?.*)?$/, (route) => {
    reads.push(new URL(route.request().url()).pathname + new URL(route.request().url()).search);
    return typeof vms === "function" ? vms(route) : json(route, vms);
  });
  await go(page, `/clusters/${detail.name}${viewer ? "" : `?site=site1&mce=${detail.mce}`}`);
  return { reads };
}

async function openNodesTab(page: Page, vms: Answer = VMS) {
  const opened = await openCluster(page, KV_DETAIL, vms);
  await openNodepoolsTab(page);
  return { ...opened, section: page.getByTestId("kv-vms") };
}

const vmRow = (page: Page, name: string) => page.getByTestId(`kv-vm-${name}`);

test.describe("A KV cluster's Nodepools tab: the VMs it runs, below its NodePools (ADR-0074, ADR-0078)", () => {
  test("below its own nodes, by Customer MCE: tenant clusters, the available ones, then the VMs not installed yet", async ({ page }) => {
    const { reads, section } = await openNodesTab(page);

    // The KV cluster's own nodes need the MCE (off here); the VMs need server-scan only
    await expect(page.getByTestId("cluster-nodes-off")).toBeVisible();
    await expect(section.getByRole("heading", { name: "VMs it runs" })).toBeVisible();
    await expect(section.getByTestId("kv-vms-summary")).toHaveText(
      "5 VMs: 3 in 3 tenant clusters, 1 available in 1 MCE's inventory, 1 not installed yet. Each name opens the VM in server-scan."
    );
    expect(reads.at(-1)).toBe(`/api/day1/clusters/${KV}/kv-vms?site=site1&mce=${SEED}`);

    // Customer MCEs by name: prep before prod
    const mces = section.locator("[data-testid^='kv-vms-mce-']");
    await expect(mces).toHaveCount(2);
    await expect(mces.nth(0)).toHaveAttribute("data-testid", `kv-vms-mce-${PREP}`);
    const prod = section.getByTestId(`kv-vms-mce-${MCE}`);
    await expect(prod).toContainText("2 in 2 tenant clusters · 1 available");

    // A tenant cluster day1 knows opens its page in Wingman; one it does not is plain text
    const heron = prod.getByTestId(`kv-vms-cluster-${HERON}`);
    await expect(heron.getByRole("link", { name: HERON })).toHaveAttribute("href", `/clusters/${HERON}?site=site1&mce=${MCE}`);
    const gone = prod.getByTestId("kv-vms-cluster-ocp4-prod-gone-site1");
    await expect(gone.getByRole("link")).toHaveCount(1); // only the VM's own server-scan link
    await expect(gone.getByTestId("kv-vms-cluster-unknown")).toHaveText("ocp4-prod-gone-site1");

    // Each VM: its server-scan page in a new tab, its size, its health, its KV node when known
    const row = vmRow(page, IN_HERON.name);
    const link = row.getByRole("link", { name: IN_HERON.name });
    await expect(link).toHaveAttribute("href", IN_HERON.url);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(row).toContainText("kv32 · 32 vCPU · 240 GiB");
    await expect(row).toContainText(`on ${NODE}`);
    await expect(row.getByTestId("node-health")).toHaveText("Healthy");
    await expect(vmRow(page, IN_GONE.name)).not.toContainText(" on ");
    await expect(vmRow(page, IN_GONE.name).getByTestId("node-health")).toHaveText("Warning");
    await expect(vmRow(page, IN_EYAL.name).getByTestId("node-flag-maintenance")).toBeVisible();
    const eyal = section.getByTestId("kv-vms-cluster-prep-eyal-site1").getByRole("link", { name: "ocp4-prep-eyal-site1" });
    await expect(eyal).toHaveAttribute("href", `/clusters/ocp4-prep-eyal-site1?site=site1&mce=${PREP}`);
    await expect(eyal).toHaveAttribute("title", "server-scan names it prep-eyal-site1");

    // The VMs available in the MCE's inventory, then the VMs no MCE has yet
    const spares = prod.getByTestId(`kv-vms-spares-${MCE}`);
    await expect(spares).toContainText("Available in the inventory");
    await expect(spares.getByTestId(`kv-vm-${SPARE.name}`)).toContainText("kv16 · 16 vCPU · 120 GiB");
    const waiting = section.getByTestId("kv-vms-not-installed");
    await expect(waiting).toContainText("Not installed yet");
    await expect(waiting.getByTestId(`kv-vm-${NEW.name}`)).toContainText("Available");
  });

  test("a search keeps the VMs whose name, cluster, MCE or node holds it", async ({ page }) => {
    const many = Array.from({ length: 9 }, (_, i) => vm(`ocp-c200-kv8-site1-m4ny000${i}`, 8, { cluster: HERON, cluster_ref: IN_HERON.cluster_ref }));
    const { section } = await openNodesTab(page, { ...VMS, vms: [...many, IN_EYAL] });

    const search = section.getByTestId("kv-vms-search");
    await search.fill("eyal");
    await expect(section.locator("[data-testid^='kv-vm-']")).toHaveCount(1);
    await expect(vmRow(page, IN_EYAL.name)).toBeVisible();
    await search.fill("nothing-like-this");
    await expect(section.getByText("No VMs match")).toBeVisible();
  });

  test("server-scan not configured: one quiet line, no error", async ({ page }) => {
    const { section } = await openNodesTab(page, (route) =>
      fulfillProblem(route, 501, "FEATURE_DISABLED", "The VMs of a KV cluster are read from server-scan, and SERVER_SCAN_URL is empty.")
    );
    await expect(section.getByTestId("kv-vms-off")).toHaveText("VMs are read from server-scan, which is not configured here (SERVER_SCAN_URL).");
    await expect(section.getByTestId("kv-vms-error")).toHaveCount(0);
  });

  test("server-scan failing is a problem with a Retry", async ({ page }) => {
    let fail = true;
    const { section } = await openNodesTab(page, (route) =>
      fail ? fulfillProblem(route, 502, "DEPENDENCY_UNAVAILABLE", "server-scan answered 500 listing servers") : json(route, VMS)
    );
    const error = section.getByTestId("kv-vms-error");
    await expect(error).toContainText("server-scan answered 500 listing servers");
    fail = false;
    await error.getByRole("button", { name: "Retry" }).click();
    await expect(section.getByTestId("kv-vms-summary")).toContainText("5 VMs");
  });

  test("no VM listed: says which collector it asked, plainly", async ({ page }) => {
    const none: KvClusterVms = {
      ...VMS, matched: [], vms: [],
      counts: { total: 0, in_clusters: 0, spares: 0, not_installed: 0, clusters: 0, mces: 0, by_mce: [], by_cluster: [] },
    };
    const { section } = await openNodesTab(page, none);
    await expect(section.getByTestId("kv-vms-summary")).toHaveText("No VMs.");
    await expect(section.getByTestId("kv-vms-empty")).toContainText(`mgr_kubevirt_${KV} or mgr_kubevirt_prod-kv-site1-az1-a`);
  });
});

test.describe("Only a KV cluster, only an admin", () => {
  test("a tenant's cluster has no VMs section and never asks for one", async ({ page }) => {
    const { reads } = await openCluster(page, DETAIL);
    await openNodepoolsTab(page);
    await expect(page.getByTestId("cluster-nodes-off")).toBeVisible();
    await expect(page.getByTestId("kv-vms")).toHaveCount(0);
    expect(reads).toEqual([]);
  });

  test("a viewer's Nodepools tab never asks for the VMs", async ({ page }) => {
    // A viewer never reads a KV cluster (a 404 for them); even on a tenant's page nothing asks
    const { reads } = await openCluster(page, { ...DETAIL, mce: null }, VMS, { viewer: true });
    await expect(clusterTab(page, "Overview")).toBeVisible();
    await openNodepoolsTab(page);
    await expect(page.getByTestId("kv-vms")).toHaveCount(0);
    expect(reads).toEqual([]);
  });
});
