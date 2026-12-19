/**
 * Search (mocked; ADR-0080): Ctrl+K on Chrome for Windows (most of the team),
 * ⌘K on a Mac, `/` outside a field, and the button in the top bar with the
 * platform's key. It finds clusters, flavors, add-ons, pending MRs, pages
 * and actions, grouped, the item last opened first; Enter opens, Esc closes.
 * A viewer finds nothing of the infrastructure, and a change freeze holds
 * the create forms with its reason. The platform is emulated as Chrome
 * reports it: `userAgentData.platform`, `navigator.platform`, the user agent.
 */

import { test, expect, type Page } from "@playwright/test";
import { mockAddons, mockSpecs } from "../fixtures/addons";
import { json, mockMR } from "../fixtures/api-handlers";
import { board, freeze, mockFreezes } from "../fixtures/freezes";
import { KV_CLUSTER, openOverview, SEED, UPGRADES_OFF, WITH_KV } from "../fixtures/overview";

test.use({ timezoneId: "UTC" });

const WINDOWS_CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const LARK = "ocp4-prod-lark-site1";
const LARK_MR = mockMR({ iid: 12, title: `[Wingman/Day1] Update cluster ${LARK}` });

/**
 * Chrome on `os` as the page sees it, whatever runs the test: the client
 * hint, the legacy field, and whether the page took Ctrl+K or ⌘K from the
 * browser (a bubbling listener sees `defaultPrevented`).
 */
async function emulate(page: Page, os: "Windows" | "macOS") {
  await page.addInitScript((name: string) => {
    const legacy = name === "Windows" ? "Win32" : "MacIntel";
    Object.defineProperty(Navigator.prototype, "platform", { get: () => legacy, configurable: true });
    const hints = { platform: name, mobile: false, brands: [{ brand: "Google Chrome", version: "131" }] };
    Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => hints, configurable: true });
    window.addEventListener("keydown", (event) => {
      if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey)) {
        (window as unknown as { searchKeyTaken: boolean }).searchKeyTaken = event.defaultPrevented;
      }
    });
  }, os);
}

/** The reads Search makes besides the Overview's: the flavors, the catalog and a pending MR. */
async function mockSearchReads(page: Page) {
  await page.route("**/api/day1/specs", (route) => json(route, mockSpecs));
  await page.route("**/api/day2/addons", (route) => json(route, mockAddons));
  await page.route("**/api/day1/approvals", (route) => json(route, [LARK_MR]));
}

const palette = (page: Page) => page.getByTestId("search-palette");
const input = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });
const group = (page: Page, id: string) => palette(page).getByTestId(`search-group-${id}`);
const option = (page: Page, label: string) => palette(page).getByRole("option").filter({ hasText: label });
const keyTaken = (page: Page) => page.evaluate(() => (window as unknown as { searchKeyTaken?: boolean }).searchKeyTaken);
/** One frame: a key the page ignored has had its chance to open anything. */
const nextFrame = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));

test.describe("Search on Chrome for Windows", () => {
  test.use({ userAgent: WINDOWS_CHROME });

  test("the top bar says Ctrl K, never ⌘, and Ctrl+K opens it, taken from the browser", async ({ page }) => {
    await emulate(page, "Windows");
    await openOverview(page, { before: mockSearchReads });

    const button = page.getByTestId("search-button");
    await expect(button.getByTestId("search-shortcut")).toHaveText("Ctrl K");
    await expect(page.locator("header")).not.toContainText("⌘");
    await expect(button).toHaveAttribute("aria-keyshortcuts", "Control+K /");

    await page.keyboard.press("Control+K");
    await expect(palette(page)).toBeVisible();
    await expect(palette(page)).toHaveAttribute("role", "dialog");
    await expect(input(page)).toBeFocused();
    expect(await keyTaken(page)).toBe(true);

    // Again closes it; ⌘K is not Windows' key
    await page.keyboard.press("Control+K");
    await expect(palette(page)).toBeHidden();
    await page.keyboard.press("Meta+K");
    await nextFrame(page);
    await expect(palette(page)).toHaveCount(0);
  });

  test("Ctrl+K opens it while typing in a field; / is a character there and opens it outside one", async ({ page }) => {
    await emulate(page, "Windows");
    await openOverview(page, { path: "/clusters", before: mockSearchReads });
    await expect(page.getByTestId("search-shortcut")).toHaveText("Ctrl K");

    const filter = page.getByPlaceholder("Search clusters...");
    await filter.fill("la");
    await filter.press("/");
    await expect(filter).toHaveValue("la/");
    await nextFrame(page);
    await expect(palette(page)).toHaveCount(0);

    await filter.press("Control+K");
    await expect(input(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeHidden();

    await page.getByRole("heading", { name: "Clusters" }).click();
    await page.keyboard.press("/");
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveValue("");
  });

  test("an admin's results are grouped, arrows move, Enter opens the cluster, and it comes back first", async ({ page }) => {
    await emulate(page, "Windows");
    await openOverview(page, { clusters: WITH_KV, before: mockSearchReads });

    await page.getByTestId("search-button").click();
    await expect(group(page, "actions")).toContainText("New cluster");
    await expect(group(page, "pages")).toContainText("Policies");

    await input(page).fill("lark");
    await expect(palette(page).getByRole("group")).toHaveText([/^Clusters/, /^Pending MRs/]);
    const first = option(page, LARK).first();
    await expect(first).toHaveAttribute("aria-selected", "true");
    await expect(first).toContainText("site1 / ocp4-prod-mce-site1-a");
    await expect(group(page, "approvals")).toContainText("!12 · day1");

    // Down past the last cluster reaches the MR, the input naming it; up comes back
    const mr = group(page, "approvals").getByRole("option");
    await page.keyboard.press("ArrowDown");
    await expect(first).toHaveAttribute("aria-selected", "false");
    await expect(mr).toHaveAttribute("aria-selected", "true");
    await expect(input(page)).toHaveAttribute("aria-activedescendant", (await mr.getAttribute("id")) ?? "missing");
    await page.keyboard.press("ArrowUp");
    await expect(first).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/clusters/${LARK}?site=site1&mce=ocp4-prod-mce-site1-a`);
    await expect(palette(page)).toHaveCount(0);

    await page.keyboard.press("Control+K");
    await expect(group(page, "recent").getByRole("option").first()).toContainText(LARK);
  });

  test("an admin finds the KV clusters, the MCEs and the seeds, and the flavors and add-ons", async ({ page }) => {
    await emulate(page, "Windows");
    await openOverview(page, { clusters: WITH_KV, before: mockSearchReads });
    // The hint shows once the page runs: its keys are listened for from then on
    await expect(page.getByTestId("search-shortcut")).toHaveText("Ctrl K");
    await page.keyboard.press("Control+K");

    await input(page).fill("kv");
    await expect(option(page, KV_CLUSTER.name)).toContainText("KV");
    await input(page).fill("seed");
    const seed = group(page, "mces").getByRole("option");
    await expect(seed).toHaveCount(1);
    await expect(seed).toContainText(SEED);
    await expect(seed).toContainText("Seed");
    await input(page).fill("cert");
    await expect(group(page, "addons")).toContainText("cert-manager");
    await input(page).fill("production");
    await expect(group(page, "flavors")).toContainText("production-standard");
    await input(page).fill("nothing-like-this");
    await expect(palette(page).getByTestId("search-empty")).toHaveText("No match for “nothing-like-this”");

    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeHidden();
  });

  test("a viewer finds no KV cluster, MCE, seed, Infrastructure page or admin action", async ({ page }) => {
    const reads: string[] = [];
    await emulate(page, "Windows");
    // As day1 lists them for a viewer: the tenants' clusters, no MCE (ADR-0068)
    const clusters = UPGRADES_OFF.map((c) => ({ ...c, mce: null, path: null }));
    await openOverview(page, {
      viewer: true,
      clusters,
      before: async () => {
        await mockSearchReads(page);
        await page.route("**/api/day1/mces", (route) => { reads.push("mces"); return json(route, []); });
      },
    });

    await expect(page.getByTestId("search-shortcut")).toHaveText("Ctrl K");
    await page.keyboard.press("Control+K");
    await expect(group(page, "pages")).toContainText("Clusters");
    await expect(group(page, "actions")).toHaveCount(0);
    for (const entry of ["Policies", "Configs", "Seeds", "Inventory", "Customer MCEs"]) await expect(group(page, "pages")).not.toContainText(entry);

    await input(page).fill("lark");
    await expect(option(page, LARK).first()).toContainText("site1");
    await expect(palette(page)).not.toContainText("ocp4-prod-mce");
    for (const typed of ["kv", "seed", "mce", "Policies", "New cluster", "Freeze"]) {
      await input(page).fill(typed);
      await expect(palette(page).getByTestId("search-empty")).toHaveText(`No match for “${typed}”`);
    }
    expect(reads).toEqual([]);
  });

  test("a whole-platform freeze holds New cluster with its reason; Freeze changes opens the red button's dialog", async ({ page }) => {
    await emulate(page, "Windows");
    const whole = freeze({ name: "freeze-now", reason: "Incident", sites: [], whole_platform: true });
    await openOverview(page, { before: async () => { await mockSearchReads(page); await mockFreezes(page, () => board([whole])); } });
    await expect(page.getByTestId("freeze-bar")).toBeVisible();

    await page.keyboard.press("Control+K");
    const held = option(page, "New cluster");
    await expect(held).toHaveAttribute("aria-disabled", "true");
    await expect(held).toContainText("Changes frozen until Tue, Dec 31, 18:00 · Incident");
    await expect(held).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(palette(page)).toBeVisible();
    await expect(page).toHaveURL("/");

    await input(page).fill("freeze");
    await expect(option(page, "Freeze changes")).not.toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    await expect(page.getByTestId("freeze-dialog")).toBeVisible();
  });
});

test.describe("Search on a Mac", () => {
  test.use({ userAgent: MAC_CHROME });

  test("the top bar says ⌘K, ⌘K opens it, and Ctrl+K stays the field's", async ({ page }) => {
    await emulate(page, "macOS");
    await openOverview(page, { path: "/clusters", before: mockSearchReads });

    await expect(page.getByTestId("search-shortcut")).toHaveText("⌘K");
    await expect(page.getByTestId("search-button")).toHaveAttribute("aria-keyshortcuts", "Meta+K /");

    const filter = page.getByPlaceholder("Search clusters...");
    await filter.click();
    await page.keyboard.press("Control+K");
    await nextFrame(page);
    await expect(palette(page)).toHaveCount(0);
    await expect(filter).toBeFocused();

    await page.keyboard.press("Meta+K");
    await expect(input(page)).toBeFocused();
    expect(await keyTaken(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(palette(page)).toBeHidden();
  });
});
