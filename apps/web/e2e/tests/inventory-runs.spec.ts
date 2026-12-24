/**
 * Inventory Management's runs, now and before (mocked; ADR-0057's 2026-12-24
 * amendment): Now holds every run still going and every run started in the
 * last hour, all shown; History the older ones, newest first, the newest ten
 * shown and ten more at a time. Each part is a table of its own under its own
 * heading, the columns of both lined up. The split follows the page's ticking
 * clock, so a run leaves Now on its own an hour after it started.
 */

import { test, expect, type Locator, type Page } from "@playwright/test";
import { go } from "../fixtures/api-handlers";
import { R650, SITE1_A, setUpInventory } from "../fixtures/inventory";
import type { InventoryRun } from "../../types";

const NOW = new Date("2026-12-24T12:00:00Z");
const MIN = 60_000;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MIN).toISOString();

const run = (id: string, overrides: Partial<InventoryRun> = {}): InventoryRun => ({
  workflow_id: `add-server-to-mce-${SITE1_A}_${R650}_${id}`, status: "completed", started_at: null, closed_at: null,
  mce: SITE1_A, infra_env: R650, slot: 1, server_name: null, origin: "pool", phase: null, error: null,
  health_checks_waived: [], ...overrides,
});

/** 37 runs that ended, started 2 h ago and then every 30 min before. */
const OLDER = Array.from({ length: 37 }, (_, i) => run(`old${i}`, { started_at: ago(120 + i * 30) }));

const COLUMNS = ["Started", "Who", "Pool", "Server", "Status", "Error"];

const now = (page: Page) => page.getByTestId("runs-now");
const history = (page: Page) => page.getByTestId("runs-history");

async function open(page: Page, runs: InventoryRun[]) {
  await page.clock.install({ time: NOW });
  await setUpInventory(page, { runs: { runs } });
  await go(page, "/inventory");
}

test.describe("The runs, now and before", () => {
  test("Now shows every run going and every run of the last hour; History the newest ten older ones, ten more at a time", async ({ page }) => {
    const going = run("going", { status: "running", phase: "waiting-for-agent", started_at: ago(3 * 24 * 60) });
    const recent = run("recent", { status: "failed", started_at: ago(20), error: "ServerReservedError: held" });
    await open(page, [...OLDER.slice(20), going, ...OLDER.slice(0, 20), recent]);

    const nowRows = now(page).getByTestId("run-row");
    await expect(nowRows).toHaveCount(2);
    await expect(nowRows.nth(0)).toHaveAttribute("data-workflow", recent.workflow_id);
    await expect(nowRows.nth(0)).toContainText("20 min ago");
    await expect(nowRows.nth(1)).toHaveAttribute("data-workflow", going.workflow_id);
    await expect(nowRows.nth(1)).toContainText("3 d ago");
    await expect(page.getByTestId("runs-running")).toHaveText("1 running");
    await expect(now(page).getByTestId("runs-now-count")).toHaveText("2");

    // Each part is a table of its own under its own heading, with its own column names, the columns lined up
    await expect(page.getByRole("table", { name: /^(Runs now|Older runs)$/ })).toHaveCount(2);
    for (const part of [now(page), history(page)]) {
      await expect(part.getByRole("columnheader")).toHaveText(COLUMNS);
    }
    for (const column of COLUMNS) {
      const left = async (part: Locator) => (await part.getByRole("columnheader", { name: column }).boundingBox())?.x;
      expect(await left(history(page))).toBe(await left(now(page)));
    }

    const rows = history(page).getByTestId("run-row");
    await expect(rows).toHaveCount(10);
    await expect(rows.nth(0)).toHaveAttribute("data-workflow", OLDER[0].workflow_id);
    await expect(rows.nth(0)).toContainText("2 h ago");
    await expect(history(page).getByTestId("runs-history-count")).toHaveText("10 of 37");

    const more = history(page).getByRole("button", { name: /^Show \d+ more$/ });
    await expect(more).toHaveText("Show 10 more");
    await more.click();
    await more.click();
    await expect(rows).toHaveCount(30);
    await expect(history(page).getByTestId("runs-history-count")).toHaveText("30 of 37");
    await expect(more).toHaveText("Show 7 more");
    await more.click();
    await expect(rows).toHaveCount(37);
    await expect(rows.nth(36)).toHaveAttribute("data-workflow", OLDER[36].workflow_id);
    await expect(history(page).getByTestId("runs-history-count")).toHaveText("37");
    await expect(more).toHaveCount(0);
  });

  test("a run that has ended leaves Now on its own an hour after it started", async ({ page }) => {
    const ended = run("ended", { started_at: ago(58) });
    await open(page, [ended]);
    await expect(now(page).getByTestId("run-row")).toHaveCount(1);
    await expect(history(page)).toHaveCount(0);

    await page.clock.fastForward("03:00");
    await expect(page.getByTestId("runs-now-empty")).toHaveText("Nothing running and no run in the last hour");
    await expect(now(page).getByTestId("run-row")).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Runs now" })).toHaveCount(0);
    await expect(now(page).getByTestId("runs-now-count")).toHaveCount(0);
    await expect(history(page).getByTestId("run-row")).toHaveAttribute("data-workflow", ended.workflow_id);
    await expect(history(page).getByTestId("runs-history-count")).toHaveText("1");
    await expect(history(page).getByRole("button", { name: /more/ })).toHaveCount(0);
  });

  test("with no run at all the section says so in one line", async ({ page }) => {
    await open(page, []);
    await expect(page.getByTestId("runs-none")).toContainText("No add-server runs");
    await expect(now(page)).toHaveCount(0);
    await expect(history(page)).toHaveCount(0);
  });
});
