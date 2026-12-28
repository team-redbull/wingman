/**
 * An MCE's or a seed's own page (mocked; ADR-0082): its nodes, read from the
 * MCE itself or, with live status off, its physical workers from server-scan;
 * the servers on their way in; the clusters it hosts; and how the day1 repo
 * sets it up. Unknown is never shown as none. Add node is add-node.spec.ts.
 */

import { test, expect, type Page } from "@playwright/test";
import { fulfillProblem, go, injectViewerAuth, json } from "../fixtures/api-handlers";
import { FREE, LOCKED } from "../fixtures/inventory";
import { R760, mceRuns, mockMceRuns, mockOwnNodes, nodeRun, ownNode, ownNodes } from "../fixtures/mce-runs";
import { SEED, SITE1_A, UPGRADES_OFF, WITH_KV, openOverview } from "../fixtures/overview";
import type { MceRuns, OwnNodes } from "../../types";

const LIVE_OFF = "Live status is off (CLUSTER_STATUS_ENABLED=false).";
const nodes = (page: Page) => page.getByTestId("mce-nodes");
const node = (page: Page, name: string) => page.locator(`[data-node="${name}"]`);
const tooltip = (page: Page) => page.locator('[data-slot="tooltip-content"]');
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

interface Reads {
  read?: Parameters<typeof mockOwnNodes>[1];
  runs?: () => MceRuns;
  name?: string;
}

/** The page of `name`, its nodes and both workflows' runs as given; each is asked again on every read. */
async function openPage(page: Page, { read = () => ownNodes(), runs = () => mceRuns(), name = SITE1_A }: Reads = {}) {
  await openOverview(page, {
    clusters: WITH_KV,
    path: name === SEED ? `/seeds/${name}` : `/mces/${name}`,
    before: async (p) => {
      await p.route("**/api/day1/mces/*/openshift-versions", (route) =>
        json(route, { mce: name, versions: ["4.18.56", "4.18.40", "4.18.22", "4.17.9", "4.16.27"], problems: [] }));
      await mockOwnNodes(p, read);
      await mockMceRuns(p, runs);
    },
  });
  await expect(page.getByTestId("mce-page").getByRole("heading", { level: 1 })).toHaveText(name);
}

test.describe("An MCE's page", () => {
  test("shows its own nodes with their state and pods, its clusters and its configuration", async ({ page }) => {
    await openPage(page);

    await expect(nodes(page)).toContainText("3, all ready");
    await expect(page.getByTestId("mce-node")).toHaveCount(3);
    await expect(node(page, "worker-0")).toContainText("WorkerReady");
    await expect(node(page, "worker-0").getByRole("meter", { name: "Pods" })).toHaveAttribute("aria-valuenow", "210");
    await expect(node(page, "worker-1")).toContainText("Cordoned");
    await expect(node(page, "master-0")).toContainText("Control plane");

    const clusters = page.getByTestId("mce-cluster");
    await expect(clusters).toHaveCount(3);
    await expect(clusters.first()).toHaveAttribute("href", `/clusters/ocp4-prod-hawk-site1?site=site1&mce=${SITE1_A}`);
    await expect(clusters.first()).toContainText("4.17.9");

    const configuration = page.getByTestId("mce-configuration");
    await expect(configuration).toContainText("4.18.22");
    await expect(configuration).not.toContainText("x86_64");
    await expect(configuration).toContainText(`sites/site1/mces/${SITE1_A}`);
    await configuration.getByRole("button", { name: "1 more" }).hover();
    await expect(tooltip(page)).toHaveText("4.16.27");
    await expect(page.getByRole("link", { name: "Inventory", exact: true })).toHaveAttribute("href", `/inventory?mce=${SITE1_A}`);
  });

  test("with live status off its physical workers come from server-scan, with no state claimed", async ({ page }) => {
    const scan = ownNode(FREE, { state: null, pods: null, allocatable_pods: null });
    await openPage(page, { read: () => ownNodes({ source: "server-scan", detail: LIVE_OFF, nodes: [scan] }) });

    await expect(node(page, FREE)).toHaveText(`${FREE}Worker`);
    await expect(page.getByTestId("mce-nodes-about")).toHaveText("1 from server-scan");
    await page.getByTestId("mce-nodes-about").hover();
    await expect(tooltip(page)).toHaveText(`Its physical workers, as server-scan last found them, with no state. ${LIVE_OFF}`);
  });

  test("nodes nothing could read are unknown, never none; a failed read says why", async ({ page }) => {
    let read: () => OwnNodes = () => ownNodes({ source: null, detail: `${LIVE_OFF} server-scan is not configured (SERVER_SCAN_URL).`, nodes: [] });
    let failing = false;
    await openPage(page, { read: () => (failing ? (route) => fulfillProblem(route, 502, "DEPENDENCY_UNAVAILABLE", "GitLab did not answer.") : read()) });
    await expect(page.getByTestId("mce-nodes-none")).toHaveText(`Unknown. ${LIVE_OFF} server-scan is not configured (SERVER_SCAN_URL).`);

    read = () => ownNodes({ source: "server-scan", detail: LIVE_OFF, nodes: [] });
    await page.reload();
    await expect(page.getByTestId("mce-nodes-none")).toHaveText("server-scan has no server installed in it.");

    failing = true;
    await page.reload();
    await expect(nodes(page)).toContainText("The nodes could not be read");
    await expect(nodes(page)).toContainText("GitLab did not answer.");
  });

  test("a server joining shows its step and who asked, and is a node once its run ends", async ({ page }) => {
    let list = ownNodes();
    let runs = mceRuns([
      nodeRun({ started_at: minutesAgo(6) }),
      nodeRun({ server_name: LOCKED, status: "failed", phase: "joining", error: "NodeNotReady", requested_by: null, started_at: minutesAgo(200), closed_at: minutesAgo(100) }),
      nodeRun({ mce: "ocp4-prod-mce-site1-b", server_name: FREE, started_at: minutesAgo(2) }),
    ]);
    await openPage(page, { read: () => list, runs: () => runs });

    const joining = page.getByTestId("mce-node-joining");
    await expect(joining).toHaveCount(2);
    await expect(joining.nth(0)).toContainText(R760);
    await expect(joining.nth(0)).toContainText("Bootingasked by alice · 6 min");
    await expect(joining.nth(1)).toContainText("Failed while joining");
    await expect(joining.nth(1)).toContainText("NodeNotReady");

    list = ownNodes({ nodes: [...list.nodes, ownNode(R760, { pods: 0 })] });
    runs = mceRuns([nodeRun({ status: "completed", phase: "completed", started_at: minutesAgo(6), closed_at: minutesAgo(0) })]);
    await expect(node(page, R760)).toBeVisible({ timeout: 20_000 });
    await expect(joining).toHaveCount(0);
  });

  test("on a phone each name has its own line and nothing overflows", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openPage(page, { read: () => ownNodes({ nodes: [ownNode(R760)] }), runs: () => mceRuns([nodeRun({ server_name: FREE, started_at: minutesAgo(6) })]) });

    const row = (await node(page, R760).boundingBox())!;
    const name = (await node(page, R760).getByText(R760).boundingBox())!;
    expect(name.width).toBeGreaterThan(row.width * 0.8);
    expect(name.height).toBeLessThan(30);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("a name the day1 repo does not have says so; a viewer sees none of it", async ({ page }) => {
    await openOverview(page, { clusters: UPGRADES_OFF, path: "/mces/ocp4-prod-mce-site9-a" });
    await expect(page.getByText("No MCE named ocp4-prod-mce-site9-a")).toBeVisible();

    await injectViewerAuth(page);
    await go(page, `/mces/${SITE1_A}`);
    await expect(page.getByTestId("admins-only")).toBeVisible();
    await expect(page.getByTestId("mce-page")).toHaveCount(0);
  });
});

test("a seed opens its page from its card, under Seeds & KV Clusters, with its KV clusters", async ({ page }) => {
  await openOverview(page, {
    clusters: WITH_KV, path: "/seeds",
    before: async (p) => { await mockOwnNodes(p, () => ownNodes({ mce: SEED })); await mockMceRuns(p, () => mceRuns()); },
  });
  await page.getByTestId("seed-link").click();
  await expect(page).toHaveURL(new RegExp(`/seeds/${SEED}$`));

  const seeds = page.locator("[data-desktop-sidebar]").getByRole("link", { name: "Seeds & KV Clusters" });
  await expect(seeds).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("mce-clusters").getByRole("heading")).toHaveText("KV clusters");
  await expect(page.getByTestId("kv-cluster")).toHaveCount(1);
  await expect(page.getByTestId("mce-node")).toHaveCount(3);
  await expect(page.getByTestId("add-node")).toBeEnabled();
  await expect(page.getByRole("link", { name: "Back to Seeds & KV Clusters" })).toHaveAttribute("href", "/seeds");
});
