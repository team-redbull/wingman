/**
 * Add node (mocked; ADR-0082): free servers join an MCE or a seed itself.
 * It is on that MCE's page, beside its nodes, held with its reason where it
 * is off or frozen; its dialog lets the workflow pick by server type and zone
 * or takes the servers chosen, never one that cannot be a node, takes no disk
 * by default and says it is wiped; and a start with no answer is never
 * offered again. The page: mce-page.spec.ts.
 */

import { test, expect, type Page } from "@playwright/test";
import { fulfillProblem, json } from "../fixtures/api-handlers";
import { board, freeze, mockFreezes } from "../fixtures/freezes";
import { FREE, LOCKED, SICK, SITE1_A } from "../fixtures/inventory";
import { BY_PATH, R760, mceRuns, mockMceRuns, mockOwnNodes, nodeRun, ownNodes, pickRun } from "../fixtures/mce-runs";
import { openOverview } from "../fixtures/overview";
import type { MceRuns } from "../../types";

const dialog = (page: Page) => page.getByRole("dialog");
const submit = (page: Page) => page.getByTestId("add-node-submit");
const disk = (page: Page) => page.getByTestId("node-disk");
const server = (page: Page, name: string) => dialog(page).getByRole("checkbox", { name });

type Options = Parameters<typeof mockMceRuns>[2] & { before?: () => Promise<unknown> };

/** The MCE's page with its nodes read, both starts mocked; what was sent comes back. */
async function open(page: Page, read: () => MceRuns = () => mceRuns(), { before, ...options }: Options = {}) {
  let starts: Awaited<ReturnType<typeof mockMceRuns>> = [];
  await openOverview(page, {
    path: `/mces/${SITE1_A}`,
    before: async () => {
      await mockOwnNodes(page, () => ownNodes());
      starts = await mockMceRuns(page, read, options);
      await before?.();
    },
  });
  await expect(page.getByTestId("mce-node").first()).toBeVisible();
  return starts;
}

/** The dialog, on its list of servers. */
async function openServers(page: Page) {
  await page.getByTestId("add-node").click();
  await dialog(page).getByRole("tab", { name: "Choose servers" }).click();
  await expect(page.getByTestId("node-server").first()).toBeVisible();
}

async function choose(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: option }).click();
}

test.describe("Add node", () => {
  test("lets the workflow pick by server type and zone, as many as are ready", async ({ page }) => {
    let runs = mceRuns();
    const starts = await open(page, () => runs);
    await page.getByTestId("add-node").click();
    await expect(dialog(page)).toContainText("The servers become nodes of this cluster itself, not Agents for hosted clusters.");
    await expect(page.getByTestId("node-zone")).toBeDisabled();
    await expect(submit(page)).toHaveText("Add nodes");
    await expect(submit(page)).toBeDisabled();

    // The types and zones are those of the servers offered: the locked and the sick ones are not counted
    await page.getByTestId("node-type").click();
    await expect(page.getByRole("option")).toHaveText([/^r650.*2 ready/, /^r760.*1 ready/]);
    await page.getByRole("option", { name: "r650" }).click();
    await expect(page.getByTestId("node-zone")).toContainText("Any zone");
    await expect(page.getByTestId("node-pool-ready")).toHaveText("2 ready in server-scan");
    await choose(page, "node-zone", "az1");
    await expect(page.getByTestId("node-pool-ready")).toHaveText("1 ready in server-scan · 1 with no zone, never drawn");

    // More than there are is not sent
    await disk(page).fill(BY_PATH);
    const count = dialog(page).getByRole("spinbutton", { name: "How many servers" });
    await count.fill("2");
    await expect(page.getByTestId("node-pool-ready")).toContainText("Only 1 ready in server-scan");
    await expect(submit(page)).toBeDisabled();
    await choose(page, "node-zone", "Any zone");
    await expect(submit(page)).toHaveText("Add 2 servers");
    await expect(page.getByTestId("node-disk-wiped")).toHaveText("Everything on this disk is wiped, on each of the 2 servers: all must have it at this path.");
    await choose(page, "node-zone", "az1");
    await count.fill("1");

    const now = new Date().toISOString();
    runs = mceRuns([pickRun(1, { started_at: now }), pickRun(2, { started_at: now, server_name: FREE, phase: "booting" })]);
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByText("1 started")).toBeVisible();
    expect(starts).toEqual([
      { path: `/api/day1/mces/${SITE1_A}/nodes`, body: { server_type: "r650", zone: "az1", count: 1, root_device: BY_PATH } },
    ]);
    // A run shows what it picks from until it has a server
    const joining = page.getByTestId("mce-node-joining");
    await expect(joining).toHaveCount(2);
    await expect(joining.nth(0)).toContainText("r650-mtl-az1no server yet");
    await expect(joining.nth(1)).toContainText(FREE);
  });

  test("adds the servers chosen to the MCE itself, on the disk typed", async ({ page }) => {
    let runs = mceRuns();
    const starts = await open(page, () => runs);
    await openServers(page);
    await expect(submit(page)).toHaveText("Add nodes");
    await expect(submit(page)).toBeDisabled();

    // Those that can be a node come first; the others say why and cannot be picked
    const rows = page.getByTestId("node-server");
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(0)).toHaveAttribute("data-server", FREE);
    await expect(page.getByTestId("node-servers-count")).toHaveText("3 of 6 can be added");
    const locked = dialog(page).locator(`[data-server="${LOCKED}"]`);
    await expect(locked.getByTestId("node-server-reason")).toHaveText("locked by add-server-to-mce");
    await expect(server(page, LOCKED)).toBeDisabled();
    await expect(server(page, SICK)).toHaveAccessibleDescription("health CRITICAL: a node must be HEALTHY with a reachable BMC");

    // Words in any order find one, and Enter chooses it without sending
    const find = dialog(page).getByRole("searchbox", { name: "Find a server" });
    await find.fill("0701 r760");
    await expect(rows).toHaveCount(1);
    await find.press("Enter");
    await expect(server(page, R760)).toBeChecked();
    expect(starts).toEqual([]);
    await expect(submit(page)).toHaveText(`Add ${R760}`);
    await expect(page.getByTestId("node-disk-wiped")).toHaveText("Everything on this disk is wiped.");
    await find.fill("");
    await dialog(page).locator(`[data-server="${FREE}"]`).click();
    await expect(page.getByTestId("node-servers-count")).toHaveText("2 chosen");
    await expect(submit(page)).toHaveText("Add 2 servers");

    // No disk by default, and only a form the installer takes
    await expect(disk(page)).toHaveValue("");
    await expect(submit(page)).toBeDisabled();
    await disk(page).fill("/dev/disk/by-id/wwn-0x5000");
    await disk(page).blur();
    await expect(page.getByTestId("node-disk-problem")).toHaveText("The installer takes only /dev/<name> or /dev/disk/by-path/<ID_PATH>.");
    await expect(submit(page)).toBeDisabled();
    await disk(page).fill(BY_PATH);
    await expect(page.getByTestId("node-disk-problem")).toHaveCount(0);

    runs = mceRuns([nodeRun({ started_at: new Date().toISOString(), phase: "allocating-server" })]);
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts).toEqual([{ path: `/api/day1/mces/${SITE1_A}/nodes`, body: { server_names: [R760, FREE], root_device: BY_PATH } }]);
    await expect(page.getByTestId("mce-node-joining")).toContainText(R760);
    await expect(page.getByTestId("mce-node-joining")).toContainText("Allocating server");
  });

  test("the disk's hint names the command, and the bond mode is folded away", async ({ page }) => {
    const starts = await open(page);
    await openServers(page);
    await page.getByTestId("node-disk-hint").hover();
    await expect(page.locator('[data-slot="tooltip-content"]')).toContainText("udevadm info -q property -n /dev/sda");
    await page.mouse.move(0, 0);

    await dialog(page).locator(`[data-server="${FREE}"]`).click();
    await disk(page).fill("/dev/sda");
    await expect(dialog(page).getByRole("radio", { name: "active-backup" })).toHaveCount(0);
    await page.getByTestId("node-bond-toggle").click();
    await dialog(page).getByRole("radio", { name: "active-backup" }).click();
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts[0].body).toEqual({ server_names: [FREE], root_device: "/dev/sda", bond_mode: "active-backup" });
  });

  test("with no answer it never offers a blind retry", async ({ page }) => {
    const starts = await open(page, () => mceRuns(), {
      start: (route) => fulfillProblem(route, 502, "AMBIGUOUS_WRITE", "The orchestrator did not answer: the run may have started."),
    });
    await openServers(page);
    await server(page, FREE).check();
    await disk(page).fill("/dev/sda");
    await submit(page).click();
    await expect(page.getByTestId("add-node-error")).toContainText("No answer: it may have started. Look at Nodes before sending again.");
    await expect(submit(page)).toBeDisabled();
    await expect(submit(page)).toHaveText(`Add ${FREE}`);
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts).toHaveLength(1);
  });

  test("says what did not start, and why", async ({ page }) => {
    const run = { workflow_id: "w", slot: null };
    await open(page, () => mceRuns(), {
      start: (route) => json(route, {
        started: 1, already_running: 0, failed: 1,
        runs: [
          { ...run, status: "started", server_name: FREE, error: null },
          { ...run, status: "failed", server_name: R760, error: "Temporal refused the start" },
        ],
      }, 202),
    });
    await openServers(page);
    await server(page, FREE).check();
    await server(page, R760).check();
    await disk(page).fill("/dev/sda");
    await submit(page).click();
    const toast = page.locator("[data-sonner-toast]");
    await expect(toast).toContainText("1 started · 1 failed");
    await expect(toast).toContainText("Temporal refused the start");
  });

  test("a server whose name gives no site can be chosen, and says to check where it is", async ({ page }) => {
    const servers = {
      mce: SITE1_A, site: "site1",
      servers: [{ name: "bay-12-0001", vendor: "dell", model: "PowerEdge R650", health: "HEALTHY", reachable: true, site: null, server_type: null, zone: null, reason: null }],
    };
    await open(page, () => mceRuns(), { servers });
    await openServers(page);
    await expect(page.getByTestId("node-server-reason")).toHaveText("Its name gives no site: check that it is at site1.");
    await server(page, "bay-12-0001").check();
    await expect(submit(page)).toHaveText("Add bay-12-0001");
  });

  test("the servers that cannot be read say so", async ({ page }) => {
    await open(page, () => mceRuns(), { servers: (route) => fulfillProblem(route, 502, "DEPENDENCY_UNAVAILABLE", "server-scan did not answer.") });
    await page.getByTestId("add-node").click();
    await expect(dialog(page)).toContainText("The free servers could not be read");
    await expect(submit(page)).toBeDisabled();
  });

  test("where it is off the button says why, and a freeze holds it", async ({ page }) => {
    const detail = "Adding a node is off in this deployment (DAY1_ADD_MCE_NODES=false).";
    let runs = mceRuns([], { add_node: { available: false, detail } });
    let frozen = board([]);
    await open(page, () => runs, { before: () => mockFreezes(page, () => frozen) });
    await expect(page.getByTestId("add-node")).toBeDisabled();
    await expect(page.getByTestId("add-node")).toHaveAccessibleDescription(detail);
    await page.getByTestId("add-node-off").hover();
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText(detail);

    runs = mceRuns();
    frozen = board([freeze({ sites: ["site1"] })]);
    await page.reload();
    await expect(page.getByTestId("add-node-frozen")).toBeVisible();
    await expect(page.getByTestId("add-node")).toBeDisabled();
  });
});
