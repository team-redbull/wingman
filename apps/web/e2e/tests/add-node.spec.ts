/**
 * Add node (mocked; ADR-0082): a free server joins an MCE or a seed itself.
 * It is on that MCE's page, beside its nodes, held with its reason where it
 * is off or frozen; its dialog finds a server by words, never picks one that
 * cannot be a node, takes no disk by default and says it is wiped; and a
 * start with no answer is never offered again. The page: mce-page.spec.ts.
 */

import { test, expect, type Page } from "@playwright/test";
import { fulfillProblem } from "../fixtures/api-handlers";
import { board, freeze, mockFreezes } from "../fixtures/freezes";
import { FREE, LOCKED, SICK, SITE1_A } from "../fixtures/inventory";
import { BY_PATH, R760, mceRuns, mockMceRuns, mockOwnNodes, nodeRun, ownNodes } from "../fixtures/mce-runs";
import { openOverview } from "../fixtures/overview";
import type { MceRuns } from "../../types";

const dialog = (page: Page) => page.getByRole("dialog");
const submit = (page: Page) => page.getByTestId("add-node-submit");
const disk = (page: Page) => page.getByTestId("node-disk");
const server = (page: Page, name: string) => dialog(page).getByRole("radio", { name });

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

async function openDialog(page: Page) {
  await page.getByTestId("add-node").click();
  await expect(page.getByTestId("node-server").first()).toBeVisible();
}

test.describe("Add node", () => {
  test("adds the server picked to the MCE itself, on the disk typed", async ({ page }) => {
    let runs = mceRuns();
    const starts = await open(page, () => runs);
    await page.getByTestId("add-node").click();
    await expect(dialog(page)).toContainText("The server becomes a node of this cluster itself, not an Agent for hosted clusters.");
    await expect(submit(page)).toHaveText("Add node");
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

    // Words in any order find one, and Enter picks it without sending
    const find = dialog(page).getByRole("searchbox", { name: "Find a server" });
    await find.fill("0701 r760");
    await expect(rows).toHaveCount(1);
    await find.press("Enter");
    await expect(server(page, R760)).toBeChecked();
    expect(starts).toEqual([]);

    // No disk by default, and only a form the installer takes
    await expect(disk(page)).toHaveValue("");
    await expect(page.getByTestId("node-disk-wiped")).toHaveText("Everything on this disk is wiped.");
    await expect(submit(page)).toHaveText(`Add ${R760}`);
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
    expect(starts).toEqual([{ path: `/api/day1/mces/${SITE1_A}/nodes`, body: { server_name: R760, root_device: BY_PATH } }]);
    await expect(page.getByTestId("mce-node-joining")).toContainText(R760);
    await expect(page.getByTestId("mce-node-joining")).toContainText("Allocating server");
  });

  test("the disk's hint names the command, and the bond mode is folded away", async ({ page }) => {
    const starts = await open(page);
    await openDialog(page);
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
    expect(starts[0].body).toEqual({ server_name: FREE, root_device: "/dev/sda", bond_mode: "active-backup" });
  });

  test("with no answer it never offers a blind retry", async ({ page }) => {
    const starts = await open(page, () => mceRuns(), {
      start: (route) => fulfillProblem(route, 502, "AMBIGUOUS_WRITE", "The orchestrator did not answer: the run may have started."),
    });
    await openDialog(page);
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

  test("a server whose name gives no site can be picked, and says to check where it is", async ({ page }) => {
    const servers = {
      mce: SITE1_A, site: "site1",
      servers: [{ name: "bay-12-0001", vendor: "dell", model: "PowerEdge R650", health: "HEALTHY", reachable: true, site: null, reason: null }],
    };
    await open(page, () => mceRuns(), { servers });
    await openDialog(page);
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
