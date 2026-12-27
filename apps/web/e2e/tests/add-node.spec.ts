/**
 * Add node (mocked; ADR-0082): a free server joins the MCE or the seed shown
 * itself. It is on the MCE's panel for an admin, held with its reason where
 * it is off or frozen; its dialog finds a server by words, never picks one
 * that cannot be a node, takes no disk by default and says it is wiped; and a
 * start with no answer is never offered again. Its runs join Runs.
 */

import { test, expect, type Page } from "@playwright/test";
import { fulfillProblem, go } from "../fixtures/api-handlers";
import { board, freeze, mockFreezes } from "../fixtures/freezes";
import { FREE, LOCKED, R650, SICK, SITE1_A, setUpInventory } from "../fixtures/inventory";
import { BY_PATH, R760, mceRuns, mockMceRuns, nodeRun } from "../fixtures/mce-runs";
import type { InventoryRun, MceRuns } from "../../types";

const NOW = new Date("2026-12-24T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const dialog = (page: Page) => page.getByRole("dialog");
const submit = (page: Page) => page.getByTestId("add-node-submit");
const disk = (page: Page) => page.getByTestId("node-disk");
const server = (page: Page, name: string) => dialog(page).getByRole("radio", { name });

async function open(page: Page, read: () => MceRuns = () => mceRuns(), options: Parameters<typeof mockMceRuns>[2] = {}) {
  await setUpInventory(page);
  return mockMceRuns(page, read, options);
}

async function openDialog(page: Page) {
  await go(page, `/inventory?mce=${SITE1_A}`);
  await page.getByTestId("add-node").click();
  await expect(page.getByTestId("node-server").first()).toBeVisible();
}

test.describe("Add node", () => {
  test("adds the server picked to the MCE itself, on the disk typed", async ({ page }) => {
    let runs = mceRuns();
    const starts = await open(page, () => runs);
    await go(page, `/inventory?mce=${SITE1_A}`);
    await page.getByTestId("add-node-about").hover();
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText(
      `Adds a server to ${SITE1_A} itself, as one of its own nodes. Install servers makes Agents, for the hosted clusters.`
    );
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
    await expect(page.getByTestId("runs-now").getByTestId("run-own-node")).toBeVisible();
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
    await expect(page.getByTestId("add-node-error")).toContainText("No answer: it may have started. Look at Runs before sending again.");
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
    await go(page, `/inventory?mce=${SITE1_A}`);
    await page.getByTestId("add-node").click();
    await expect(dialog(page)).toContainText("The free servers could not be read");
    await expect(submit(page)).toBeDisabled();
  });

  test("where it is off the button says why, and a freeze holds it", async ({ page }) => {
    const detail = "Adding a node is off in this deployment (DAY1_ADD_MCE_NODES=false).";
    let runs = mceRuns([], { add_node: { available: false, detail } });
    let frozen = board([]);
    await open(page, () => runs);
    await mockFreezes(page, () => frozen);
    await go(page, `/inventory?mce=${SITE1_A}`);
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

test.describe("A node's run among the add-server runs", () => {
  const draw: InventoryRun = {
    workflow_id: `add-server-to-mce-${SITE1_A}_${R650}_1`, status: "completed", started_at: ago(20), closed_at: ago(5), mce: SITE1_A,
    infra_env: R650, slot: 1, server_name: FREE, origin: "pool", phase: "completed", error: null, health_checks_waived: [],
  };

  test("joins Now and History, with who asked and that it is the MCE's own node", async ({ page }) => {
    await page.clock.install({ time: NOW });
    await setUpInventory(page, { runs: { runs: [draw] } });
    await mockMceRuns(page, () => mceRuns([
      nodeRun({ started_at: ago(6) }),
      nodeRun({ server_name: LOCKED, status: "failed", phase: "joining", error: "NodeNotReady", requested_by: null, started_at: ago(200), closed_at: ago(100) }),
    ]));
    await go(page, "/inventory");

    const now = page.getByTestId("runs-now").getByTestId("run-row");
    await expect(now).toHaveCount(2);
    await expect(now.nth(0)).toContainText("alice");
    await expect(now.nth(0)).toContainText(`Own node${SITE1_A}`);
    await expect(now.nth(0)).toContainText(R760);
    await expect(now.nth(0)).toContainText("booting");
    await expect(now.nth(1)).toContainText("herzi or a person");
    await expect(page.getByTestId("runs-running")).toHaveText("1 running");

    const older = page.getByTestId("runs-history").getByTestId("run-row");
    await expect(older).toHaveCount(1);
    await expect(older).toContainText("Unknown");
    await expect(older).toContainText("NodeNotReady");
  });

  test("one list that cannot be read leaves the other's, and says which is missing", async ({ page }) => {
    await page.clock.install({ time: NOW });
    const down = "The orchestrator did not answer.";
    let failing: "nodes" | "agents" = "nodes";
    await setUpInventory(page, {
      runs: (route) => (failing === "agents" ? fulfillProblem(route, 502, "DEPENDENCY_UNAVAILABLE", down) : route.fulfill({ json: { runs: [draw] } })),
    });
    await mockMceRuns(page, () => (failing === "nodes" ? (route) => fulfillProblem(route, 502, "DEPENDENCY_UNAVAILABLE", down) : mceRuns([nodeRun({ started_at: ago(6) })])));
    await go(page, "/inventory");
    await expect(page.getByTestId("runs-missing")).toHaveText(`The runs that add an MCE's own nodes are not shown: they could not be read. ${down}`);
    await expect(page.getByTestId("run-row")).toHaveCount(1);
    await expect(page.getByTestId("run-row")).toContainText(R650);

    failing = "agents";
    await page.reload();
    await expect(page.getByTestId("runs-missing")).toHaveText(`The runs that install servers into pools are not shown: they could not be read. ${down}`);
    await expect(page.getByTestId("run-row")).toHaveCount(1);
    await expect(page.getByTestId("run-own-node")).toBeVisible();
  });
});
