/**
 * Inventory Management's Ready, Needs fix and Total, and installing below
 * HEALTHY (mocked; ADR-0057's 3.38.0 and 2026-12-05 amendments,
 * docs/notes/2026-11-13-inventory-management-api.md). The dialog's Max health
 * sets the workflow's `max_health`, for a pool draw or the servers that may be
 * checked; below HEALTHY it is sent only after the confirmation step, and
 * Back sends nothing. One no tier takes (its BMC unreachable) cannot be chosen.
 */

import { test, expect, type Page } from "@playwright/test";
import { fulfillProblem, go } from "../fixtures/api-handlers";
import { CANDIDATES, FREE, LOCKED, OVERVIEW, R650, SICK, SITE1_A, setUpInventory } from "../fixtures/inventory";

const card = (page: Page, mce: string) => page.locator(`section[data-mce="${mce}"]`);
const pool = (page: Page, infraEnv: string) => card(page, SITE1_A).locator(`tr[data-pool="${infraEnv}"]`);
const dialog = (page: Page) => page.getByTestId("add-servers-dialog");
const tooltip = (page: Page) => page.locator("[data-slot=tooltip-content][data-open]");

/** The level Max health shows (its trigger's value, without the arrow). */
const maxHealthValue = (page: Page) => dialog(page).getByTestId("max-health-trigger").locator("[data-slot=select-value]");

async function setMaxHealth(page: Page, tier: string) {
  await dialog(page).getByTestId("max-health-trigger").click();
  await page.getByRole("option", { name: new RegExp(`^${tier}`) }).click();
  await expect(maxHealthValue(page)).toHaveText(tier);
}

/** Opens the pool's dialog on Choose servers, sets Max health (unless `null`), then checks the servers. */
async function chooseServers(page: Page, maxHealth: string | null, ...names: string[]) {
  await pool(page, R650).getByRole("button", { name: `Install servers into ${R650}` }).click();
  await dialog(page).getByRole("tab", { name: "Choose servers" }).click();
  if (maxHealth !== null) await setMaxHealth(page, maxHealth);
  for (const name of names) await dialog(page).getByRole("checkbox", { name: `Install ${name}` }).click();
}

test.describe("Ready, Needs fix and Total", () => {
  test("each pool shows them, the MCE its total, and each column says what it means", async ({ page }) => {
    await setUpInventory(page);
    await go(page, "/inventory");
    const r650 = pool(page, R650);
    await expect(r650.getByTestId("pool-ready")).toHaveText("1");
    await expect(r650.getByTestId("pool-needs-fix")).toHaveText("1");
    await expect(r650.getByTestId("pool-total")).toHaveText("4");
    const none = pool(page, "");
    await expect(none.getByTestId("pool-ready")).toHaveText("—");
    await expect(none.getByTestId("pool-needs-fix")).toHaveText("—");
    await expect(none.getByTestId("pool-total")).toHaveText("4");
    await card(page, SITE1_A).getByRole("button", { name: "About Total" }).hover();
    await expect(tooltip(page)).toContainText("Available + Ready + Needs fix");
    await expect(tooltip(page)).toContainText("Locked, in-maintenance and contested servers are not counted");
    await card(page, SITE1_A).getByRole("button", { name: "About the total" }).hover();
    await expect(tooltip(page)).toContainText("6 available + 1 ready + 1 needs a fix");
    await card(page, SITE1_A).getByRole("button", { name: "About Ready" }).hover();
    await expect(tooltip(page)).toContainText("a run may still refuse one");
  });

  test("either count opens the pool's servers in their groups, a server that needs a fix with why", async ({ page }) => {
    await setUpInventory(page);
    await go(page, "/inventory");
    const needsFix = pool(page, R650).getByRole("button", { name: `1 needs a fix for ${R650}` });
    await needsFix.click();
    await expect(needsFix).toHaveAttribute("aria-expanded", "true");
    await expect(pool(page, R650).getByRole("button", { name: `1 ready in server-scan for ${R650}` })).toHaveAttribute("aria-expanded", "true");
    const groups = page.getByTestId("candidate-group");
    // The headings are set in capitals: compare what is read, ignoring case
    await expect(groups).toHaveText([/^ready · 1$/i, /^needs fix · 1$/i, /^not offered · 2$/i], { useInnerText: true });
    await expect(page.locator(`[data-server="${SICK}"]`).getByTestId("candidate-problems")).toHaveText("health CRITICAL");
    await expect(page.locator(`[data-server="${FREE}"]`).getByTestId("candidate-problems")).toHaveCount(0);
    await needsFix.click();
    await expect(page.getByTestId("candidate")).toHaveCount(0);
  });
});

test.describe("A zoned pool's servers with no zone (ADR-0057's 2026-12-17 amendment)", () => {
  test("the row, the list and the dialog say how many its draw never takes", async ({ page }) => {
    const zoned = { ...OVERVIEW.mces[0].pools[1], no_zone: 2 };
    const site1a = { ...OVERVIEW.mces[0], pools: OVERVIEW.mces[0].pools.map((p) => (p.infra_env === R650 ? zoned : p)) };
    await setUpInventory(page, {
      overview: { ...OVERVIEW, mces: [site1a, ...OVERVIEW.mces.slice(1)] },
      candidates: { ...CANDIDATES, no_zone: 2 },
    });
    await go(page, "/inventory");
    const note = pool(page, R650).getByTestId("pool-no-zone");
    await expect(note).toHaveText("+2 no zone");
    await note.hover();
    await expect(tooltip(page)).toContainText("2 more free servers named for it have no zone in server-scan: a pool draw into az1 never takes them.");
    await pool(page, R650).getByRole("button", { name: `1 ready in server-scan for ${R650}` }).click();
    await expect(page.getByTestId("candidates-no-zone")).toContainText("Set their zone in server-scan to count them here.");
    await pool(page, R650).getByRole("button", { name: `Install servers into ${R650}` }).click();
    await expect(page.getByTestId("add-servers-ready")).toHaveText("1 ready in server-scan · 1 needs a fix · 2 with no zone, never drawn");
  });
});

test.describe("Installing below HEALTHY with Max health", () => {
  test("a pool draw at HEALTHY, the default, sends no max_health and asks nothing more", async ({ page }) => {
    const calls = await setUpInventory(page);
    await go(page, "/inventory");
    await pool(page, R650).getByRole("button", { name: `Install servers into ${R650}` }).click();
    await expect(page.getByTestId("add-servers-ready")).toHaveText("1 ready in server-scan · 1 needs a fix");
    await expect(maxHealthValue(page)).toHaveText("HEALTHY");
    await expect(dialog(page).getByTestId("max-health-note")).toHaveText("Each run takes a HEALTHY server only.");
    await dialog(page).getByRole("spinbutton", { name: "How many servers" }).fill("2");
    await dialog(page).getByRole("button", { name: "Install 2", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.starts).toEqual([{ count: 2 }]);
  });

  test("a pool draw below HEALTHY says what each run takes, asks first, and sends max_health with the count", async ({ page }) => {
    const calls = await setUpInventory(page);
    await go(page, "/inventory");
    await pool(page, R650).getByRole("button", { name: `Install servers into ${R650}` }).click();
    await setMaxHealth(page, "MAJOR");
    await expect(dialog(page).getByTestId("max-health-note")).toContainText("Each run takes the best server it finds: HEALTHY, else WARNING, else MAJOR.");
    await dialog(page).getByRole("spinbutton", { name: "How many servers" }).fill("2");
    await dialog(page).getByRole("button", { name: "Install 2…" }).click();
    const confirm = page.getByTestId("waiver-confirm");
    await expect(dialog(page).getByRole("heading", { name: "Install below HEALTHY?" })).toBeVisible();
    await expect(confirm).toContainText("each of the 2 runs takes the best server it finds, HEALTHY, else WARNING, else MAJOR");
    await expect(confirm.getByTestId("waiver-server")).toHaveCount(0);
    expect(calls.starts).toEqual([]);
    await dialog(page).getByRole("button", { name: "Install, accepting MAJOR" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.starts).toEqual([{ count: 2, max_health: "MAJOR" }]);
  });

  test("Choose servers lists a server that needs a fix only once Max health reaches its tier, and says what it hides", async ({ page }) => {
    await setUpInventory(page);
    await go(page, "/inventory");
    await chooseServers(page, null);
    const sick = dialog(page).locator(`[data-server="${SICK}"]`);
    const hidden = dialog(page).getByTestId("candidates-hidden-by-health");
    await expect(sick).toHaveCount(0);
    await expect(dialog(page).getByTestId("max-health-note")).toHaveText("Only ready servers are listed: raise it to list those that need a fix.");
    await expect(hidden).toHaveText("1 worse than HEALTHY is hidden: raise Max health to list it.");
    await setMaxHealth(page, "MAJOR");
    await expect(sick).toHaveCount(0);
    await setMaxHealth(page, "CRITICAL");
    await expect(dialog(page).getByRole("checkbox", { name: `Install ${SICK}` })).toBeEnabled();
    await expect(sick.getByTestId("candidate-problems")).toHaveText("health CRITICAL");
    await expect(hidden).toHaveCount(0);
    await expect(dialog(page).getByRole("checkbox", { name: `Install ${LOCKED}` })).toBeDisabled();
  });

  test("lowering Max health unchecks the servers it no longer takes", async ({ page }) => {
    await setUpInventory(page);
    await go(page, "/inventory");
    await chooseServers(page, "CRITICAL", FREE, SICK);
    await expect(dialog(page).getByRole("button", { name: "Install 2…" })).toBeEnabled();
    await setMaxHealth(page, "HEALTHY");
    await expect(dialog(page).locator(`[data-server="${SICK}"]`)).toHaveCount(0);
    await expect(dialog(page).getByRole("checkbox", { name: `Install ${FREE}` })).toBeChecked();
    await expect(dialog(page).getByRole("button", { name: "Install 1", exact: true })).toBeEnabled();
    await setMaxHealth(page, "CRITICAL");
    await expect(dialog(page).getByRole("checkbox", { name: `Install ${SICK}` })).not.toBeChecked();
  });

  test("a ready server is installed at once, at HEALTHY (nothing more sent)", async ({ page }) => {
    const calls = await setUpInventory(page);
    await go(page, "/inventory");
    await chooseServers(page, null, FREE);
    await dialog(page).getByRole("button", { name: "Install 1", exact: true }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.starts).toEqual([{ server_names: [FREE] }]);
  });

  test("naming one asks first, says the tier it accepts and what is still refused, and sends max_health once confirmed", async ({ page }) => {
    const calls = await setUpInventory(page);
    await go(page, "/inventory");
    await chooseServers(page, "CRITICAL", SICK);
    await expect(dialog(page).getByRole("checkbox", { name: `Install ${LOCKED}` })).toBeDisabled();
    await expect(page.getByTestId("add-servers-needs-fix")).toContainText("1 needs a fix: you confirm its health tier is accepted next");
    await dialog(page).getByRole("button", { name: "Install 1…" }).click();
    const confirm = page.getByTestId("waiver-confirm");
    await expect(dialog(page).getByRole("heading", { name: "Install below HEALTHY?" })).toBeVisible();
    await expect(confirm.getByTestId("waiver-server")).toHaveText([`${SICK}health CRITICAL`]);
    await expect(confirm).toContainText("The request accepts server-scan health down to CRITICAL (max_health) for this server");
    await expect(confirm).toContainText("At any tier it still refuses a network that is not HEALTHY");
    expect(calls.starts).toEqual([]);
    await dialog(page).getByRole("button", { name: "Install, accepting CRITICAL" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.starts).toEqual([{ server_names: [SICK], max_health: "CRITICAL" }]);
  });

  test("a server no level installs (its BMC unreachable) needs a fix, \"fix first\", and Choose servers never lists it", async ({ page }) => {
    const gone = { ...CANDIDATES.candidates[1], health_problems: ["health CRITICAL", "BMC unreachable"], max_health: null };
    await setUpInventory(page, { candidates: { ...CANDIDATES, candidates: [CANDIDATES.candidates[0], gone, ...CANDIDATES.candidates.slice(2)] } });
    await go(page, "/inventory");
    await pool(page, R650).getByRole("button", { name: `1 needs a fix for ${R650}` }).click();
    await expect(page.locator(`[data-server="${SICK}"]`).getByTestId("candidate-problems")).toHaveText("health CRITICAL · BMC unreachable · fix first");
    await pool(page, R650).getByRole("button", { name: `Install servers into ${R650}` }).click();
    await dialog(page).getByRole("tab", { name: "Choose servers" }).click();
    await setMaxHealth(page, "CRITICAL");
    await expect(dialog(page).locator(`[data-server="${SICK}"]`)).toHaveCount(0);
    await expect(dialog(page).getByTestId("candidates-hidden-by-health")).toHaveText("1 needs its fix before any level installs it.");
  });

  test("with a ready server beside it, the confirmation says the waiver covers both", async ({ page }) => {
    const calls = await setUpInventory(page);
    await go(page, "/inventory");
    await chooseServers(page, "CRITICAL", FREE, SICK);
    await dialog(page).getByRole("button", { name: "Install 2…" }).click();
    await expect(page.getByTestId("waiver-confirm")).toContainText("all 2 servers of this request, the 1 ready too");
    await expect(page.getByTestId("waiver-server")).toHaveCount(1);
    await dialog(page).getByRole("button", { name: "Install, accepting CRITICAL" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.starts).toEqual([{ server_names: [FREE, SICK], max_health: "CRITICAL" }]);
  });

  test("Back returns to the choice and Cancel closes: nothing is sent", async ({ page }) => {
    const calls = await setUpInventory(page);
    await go(page, "/inventory");
    await chooseServers(page, "CRITICAL", SICK);
    await dialog(page).getByRole("button", { name: "Install 1…" }).click();
    await dialog(page).getByRole("button", { name: "Back" }).click();
    await expect(page.getByTestId("waiver-confirm")).toHaveCount(0);
    await expect(dialog(page).getByRole("checkbox", { name: `Install ${SICK}` })).toBeChecked();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.starts).toEqual([]);
  });

  test("day1's 422 is shown on the confirmation, which sends nothing more", async ({ page }) => {
    const calls = await setUpInventory(page, {
      start: (route) =>
        fulfillProblem(route, 422, "VALIDATION_ERROR", "the orchestrator refused adding 1 server(s)", {
          problems: ["max_health: extra inputs are not permitted"],
        }),
    });
    await go(page, "/inventory");
    await chooseServers(page, "CRITICAL", SICK);
    await dialog(page).getByRole("button", { name: "Install 1…" }).click();
    await dialog(page).getByRole("button", { name: "Install, accepting CRITICAL" }).click();
    await expect(page.getByTestId("add-servers-error")).toContainText("max_health: extra inputs are not permitted");
    await expect(page.getByTestId("waiver-confirm")).toBeVisible();
    expect(calls.starts).toEqual([{ server_names: [SICK], max_health: "CRITICAL" }]);
  });

  test("a run that installed below HEALTHY says so, and the tier", async ({ page }) => {
    const accepted = {
      workflow_id: `add-server-to-mce-${SITE1_A}_${SICK.toLowerCase()}`, status: "running", started_at: "2026-11-13T12:00:00+00:00",
      closed_at: null, mce: SITE1_A, infra_env: null, slot: null, server_name: SICK, origin: "named" as const,
      phase: "waiting-for-agent", error: null, health_checks_waived: ["server-scan-health: overall CRITICAL, accepted by max_health CRITICAL"],
    };
    await setUpInventory(page, { runs: { runs: [accepted] }, overview: OVERVIEW });
    await go(page, "/inventory");
    const marker = page.getByTestId("run-row").getByTestId("run-waived");
    await expect(marker).toHaveText("below HEALTHY");
    await marker.hover();
    await expect(tooltip(page)).toContainText("Installed below HEALTHY on request: server-scan-health: overall CRITICAL, accepted by max_health CRITICAL");
  });
});
