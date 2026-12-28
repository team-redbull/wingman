/**
 * The network switch (mocked; ADR-0081): once another network's Wingman is
 * imported, the top bar switches the whole app between this network and its
 * copy, never both. The copy is read-only: a calm line says so, its writes
 * are held with the reason, a page its copy does not carry says so, and the
 * URL carries the network through links and reloads.
 */

import { test, expect, type Page } from "@playwright/test";
import { go, injectAdminAuth, injectViewerAuth, json, mockDashboardApis } from "../fixtures/api-handlers";
import { board, HERON, KV, MCE, mockNetwork2, mockNetworks, N2_CLUSTERS, networkImport, SEED } from "../fixtures/networks";
import type { ClusterStatus, NetworkBoard } from "../../types";

const LOCAL: ClusterStatus = { ...N2_CLUSTERS[1], name: "ocp4-prod-lark-site1", site: "site1", mce: "ocp4-prod-mce-site1-a" };
const tooltip = (page: Page) => page.locator("[data-slot=tooltip-content][data-open]");

/** Open the Network dropdown and choose `network` (ADR-0081: a dropdown, so six networks fit). */
async function choose(page: Page, network: string) {
  await page.getByTestId("network-switch").click();
  await page.getByRole("option", { name: network }).click();
}

async function open(page: Page, path: string, { answer = () => board(), viewer = false }: { answer?: () => NetworkBoard; viewer?: boolean } = {}) {
  await page.clock.setFixedTime(new Date("2026-12-21T10:00:00Z"));
  await injectAdminAuth(page);
  if (viewer) await injectViewerAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/clusters", (route) => json(route, [LOCAL]));
  await mockNetworks(page, answer);
  await mockNetwork2(page);
  await go(page, path);
}

test.describe("Network switch", () => {
  test("is not drawn while nothing is imported", async ({ page }) => {
    await open(page, "/clusters", { answer: () => board([networkImport({ imported: false, ok: false, last_success_at: null })]) });
    await expect(page.getByTestId(`cluster-row-${LOCAL.name}`)).toBeVisible();
    await expect(page.getByTestId("network-switch")).toHaveCount(0);
    await expect(page.getByTestId("network-mode")).toHaveCount(0);
  });

  test("shows network2's clusters, read-only, and the URL carries it through a reload", async ({ page }) => {
    await open(page, "/clusters");
    const toggle = page.getByTestId("network-switch");
    await expect(toggle.locator("[data-slot=select-value]")).toHaveText("network1");
    await toggle.click();
    await expect(page.getByRole("option")).toHaveText(["network1", "network2"]);
    await expect(page.getByRole("option", { name: "network2" }).locator("[data-tone]")).toHaveAttribute("data-tone", "calm");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId(`cluster-row-${LOCAL.name}`)).toBeVisible();

    await choose(page, "network2");
    await expect(page).toHaveURL(/\/clusters\?network=network2$/);
    await expect(page.getByTestId(`cluster-row-${HERON}`)).toBeVisible();
    await expect(page.getByTestId(`cluster-row-${LOCAL.name}`)).toHaveCount(0);
    const mode = page.getByTestId("network-mode");
    await expect(mode).toHaveAttribute("aria-label", "network2 · read-only · synced 4 min ago");
    await expect(mode).toHaveAttribute("data-tone", "calm");
    await expect(toggle.locator("[data-slot=select-value]")).toHaveText("network2");
    await expect(toggle).toHaveAttribute("data-network", "network2");

    // A write is held, with the reason on hover
    await expect(page.getByTestId("clusters-new-cluster")).toHaveCount(0);
    await page.getByTestId("clusters-new-cluster-frozen").hover();
    await expect(tooltip(page)).toHaveText("network2 is read-only here");

    await page.reload();
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByTestId(`cluster-row-${HERON}`)).toBeVisible();
    await expect(page.getByTestId("network-mode")).toBeVisible();

    // A link without the parameter keeps the network shown
    await page.getByTestId(`cluster-row-${HERON}`).getByRole("link", { name: HERON }).click();
    await expect(page).toHaveURL(new RegExp(`/clusters/${HERON}\\?.*network=network2`));

    await choose(page, "network1");
    await expect(page).toHaveURL(/\/clusters$/);
    await expect(page.getByTestId(`cluster-row-${LOCAL.name}`)).toBeVisible();
    await expect(page.getByTestId("network-mode")).toHaveCount(0);
  });

  test("a network2 cluster's page holds its writes and has no history", async ({ page }) => {
    await open(page, `/clusters/${HERON}?network=network2`);
    await expect(page.getByRole("heading", { name: HERON })).toBeVisible();
    await expect(page.getByTestId("cluster-edit")).toBeDisabled();
    await expect(page.getByRole("tab", { name: "History" })).toHaveCount(0);
    await expect(page.getByTitle("View in GitLab")).toHaveCount(0);
    await page.getByTestId("cluster-edit-frozen").hover();
    await expect(tooltip(page)).toHaveText("network2 is read-only here");
    await expect(page.getByTestId("freeze-button")).toBeDisabled();
  });

  test("network2's clusters show the live status it sent, with its reasons and how old it is", async ({ page }) => {
    await open(page, "/clusters?network=network2");
    const row = page.getByTestId(`cluster-row-${HERON}`);
    await expect(row.getByText("Error")).toBeVisible();
    await expect(page.getByTestId(`cluster-row-${N2_CLUSTERS[1].name}`).getByText("Ready")).toBeVisible();
    await row.getByRole("link", { name: HERON }).click();
    await expect(page.getByText("Degraded=True reason=EtcdDegraded msg=2 of 3 etcd members are healthy")).toBeVisible();
    await expect(page.getByTestId("live-status-age")).toHaveText("as of 4 min ago");
    // Its NodePools with their reasons, since the copy has no nodes to open
    const pools = page.getByTestId("live-status-node-pools");
    await expect(pools.getByTestId("zone-health")).toHaveText("2/3 ready");
    await expect(pools).toContainText("AllMachinesReady=False msg=1 of 3 machines is not ready");
    await page.getByRole("tab", { name: "Nodepools" }).click();
    await expect(page.getByTestId("cluster-nodes-off")).toHaveText("network2's copy has no nodes; its NodePools' live status is in Overview");
  });

  test("network2's Infrastructure has its MCEs, seeds and KV clusters, and leaves the inventory out", async ({ page }) => {
    await open(page, "/clusters?network=network2");
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Infrastructure" }).click();
    await expect(page).toHaveURL(/\/infrastructure\?network=network2$/);
    await expect(page.getByTestId("stat-customer-mces")).toContainText("1");
    await expect(page.getByTestId("stat-kv-clusters")).toContainText("1");
    await expect(page.getByTestId("stat-free-servers")).toHaveCount(0);
    await expect(page.getByTestId("infrastructure-actions")).toHaveCount(0);
    await expect(page.getByTestId("attention-none")).toBeVisible();

    await page.getByRole("link", { name: "Customer MCEs", exact: true }).first().click();
    const mce = page.locator(`[data-mce="${MCE}"]`);
    await expect(mce).toContainText("4.18.30-x86_64");
    await expect(page.getByRole("button", { name: /Create MCE/ })).toHaveCount(0);
    await mce.getByRole("link", { name: `${MCE}: its hosted clusters` }).click();
    await expect(page).toHaveURL(new RegExp(`/clusters\\?.*mce=${MCE}.*network=network2`));
    await expect(page.getByTestId(`cluster-row-${HERON}`)).toBeVisible();
  });

  test("network2's seeds show their KV clusters with their status, and create none", async ({ page }) => {
    await open(page, "/seeds?network=network2");
    const seed = page.locator(`[data-seed="${SEED}"]`);
    const kv = seed.locator(`[data-cluster="${KV}"]`);
    await expect(kv).toContainText("12/40");
    await expect(seed.getByTestId("seed-link"), "its page is this network's").toHaveCount(0);
    await expect(kv).toContainText("Provisioning");
    await expect(seed.getByTestId("seed-create-kv")).toBeDisabled();
    await seed.getByTestId("seed-create-kv-frozen").hover();
    await expect(tooltip(page)).toHaveText("network2 is read-only here");
  });

  test("a page network2's copy does not carry says so, and the sidebar leaves it out", async ({ page }) => {
    await open(page, "/approvals?network=network2");
    const notHere = page.getByTestId("network-not-available");
    await expect(notHere).toContainText("Not available for network2");
    await expect(page.getByRole("link", { name: "Approvals" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Clusters" })).toHaveAttribute("href", "/clusters?network=network2");

    await notHere.getByRole("button", { name: "Open in network1" }).click();
    await expect(page).toHaveURL(/\/approvals$/);
    await expect(page.getByTestId("network-not-available")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Approvals" })).toBeVisible();
  });

  test("a stale import shows the mode in a warning tone, why in its hint", async ({ page }) => {
    await open(page, "/clusters?network=network2", {
      answer: () => board([networkImport({ stale: true, ok: false, error: "query info failed: HTTP 503" })]),
    });
    const mode = page.getByTestId("network-mode");
    await expect(mode).toHaveAttribute("data-tone", "warning");
    await mode.hover();
    await expect(page.getByTestId("network-mode-hint")).toContainText("Stale: no import for longer than expected.");
    await expect(page.getByTestId("network-mode-hint")).toContainText("Last try failed: query info failed: HTTP 503");
  });

  test("a viewer switches too, and reads what the role allows", async ({ page }) => {
    await open(page, "/clusters?network=network2", { viewer: true });
    await expect(page.getByTestId(`cluster-row-${HERON}`)).toBeVisible();
    await expect(page.getByTestId("network-mode")).toHaveAttribute("data-tone", "calm");
    await expect(page.getByTestId("freeze-button")).toHaveCount(0);
  });
});
