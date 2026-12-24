/**
 * Inventory Management by hand, as people use it (mocked; the bugs found on
 * 2026-12-24): in Choose servers a click on a server's row picks it, not only
 * on its small box; a search for an InfraEnv the lists lack offers that name
 * instead of a dead end; and Enter in the page's InfraEnv search picks the
 * first one found. Then the search itself: each word of the name, and what
 * this MCE lacks found on the other MCEs.
 */

import { test, expect, type Page } from "@playwright/test";
import { go } from "../fixtures/api-handlers";
import { CANDIDATES, FREE, LOCKED, R650, SITE1_A, SITE1_B, SITE1_B_POOL, UNLABELLED, setUpInventory } from "../fixtures/inventory";

const dialog = (page: Page) => page.getByTestId("add-servers-dialog");
const row = (page: Page, server: string) => dialog(page).locator(`[data-testid="candidate"][data-server="${server}"]`);

async function openChooseServers(page: Page) {
  const calls = await setUpInventory(page, { candidates: CANDIDATES });
  await go(page, "/inventory");
  await page.locator(`section[data-mce="${SITE1_A}"] tr[data-pool="${R650}"]`).getByRole("button", { name: `Install servers into ${R650}` }).click();
  await dialog(page).getByRole("tab", { name: "Choose servers" }).click();
  await expect(row(page, FREE)).toBeVisible();
  return calls;
}

test.describe("Choose servers", () => {
  test("a click on a server's name picks it, a second unpicks it; one that cannot be picked stays out", async ({ page }) => {
    await openChooseServers(page);
    const box = row(page, FREE).getByRole("checkbox", { name: `Install ${FREE}` });
    await row(page, FREE).getByText(FREE.slice(-10)).click();
    await expect(box).toHaveAttribute("aria-checked", "true");
    await expect(row(page, FREE)).toHaveAttribute("data-picked", "true");
    await row(page, FREE).getByText(FREE.slice(-10)).click();
    await expect(box).toHaveAttribute("aria-checked", "false");
    // The box itself still picks, once
    await box.click();
    await expect(box).toHaveAttribute("aria-checked", "true");

    await row(page, LOCKED).click();
    await expect(row(page, LOCKED).getByRole("checkbox")).toHaveAttribute("aria-checked", "false");
  });

  test("a search, then a click on the server found, picks it and installs it", async ({ page }) => {
    const calls = await openChooseServers(page);
    await dialog(page).getByRole("searchbox", { name: "Search the servers" }).fill(FREE.slice(-4));
    await expect(dialog(page).getByTestId("candidate")).toHaveCount(1);
    await row(page, FREE).click();
    await dialog(page).getByRole("button", { name: "Install 1" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.starts).toEqual([{ server_names: [FREE] }]);
  });
});

test.describe("The dialog's InfraEnv", () => {
  test("a name searched for and not listed is offered as itself, and installs there", async ({ page }) => {
    const calls = await setUpInventory(page);
    await go(page, "/inventory");
    await page.getByTestId("install-servers").click();
    await dialog(page).getByRole("combobox", { name: "InfraEnv" }).click();
    await page.getByRole("combobox", { name: "Search InfraEnvs…" }).fill("c200-mtl-az2");
    const offered = page.getByRole("option").filter({ has: page.getByText("c200-mtl-az2", { exact: true }) });
    await expect(offered).toContainText("Another InfraEnv: install into this name");
    await offered.click();
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(dialog(page).getByRole("textbox", { name: "InfraEnv name" })).toHaveValue("c200-mtl-az2");
    await dialog(page).getByRole("button", { name: "Install 1" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(calls.paths).toEqual([`/api/day1/inventory/mces/${SITE1_A}/infra-envs/c200-mtl-az2/add-servers`]);
  });

  test("while the search finds a listed one, Enter picks that one, not the text", async ({ page }) => {
    await setUpInventory(page);
    await go(page, "/inventory");
    await page.getByTestId("install-servers").click();
    await dialog(page).getByRole("combobox", { name: "InfraEnv" }).click();
    const search = page.getByRole("combobox", { name: "Search InfraEnvs…" });
    await search.fill("r650-mtl");
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option")).not.toContainText("Another InfraEnv");
    await search.press("Enter");
    await expect(dialog(page).getByRole("combobox", { name: "InfraEnv" })).toContainText(R650);
  });
});

test("Enter in the InfraEnv search picks the first found and empties the box for the next", async ({ page }) => {
  await setUpInventory(page);
  await go(page, "/inventory");
  await page.getByTestId("infra-env-picker").click();
  const search = page.getByTestId("infra-env-choices").getByRole("searchbox", { name: "Find an InfraEnv" });
  await search.fill("r650");
  await search.press("Enter");
  await expect(search).toHaveValue("");
  await search.fill("hp-gen12");
  await search.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("infra-env-picker")).toHaveAccessibleName("InfraEnvs: 2 InfraEnvs picked");
  await expect(page).toHaveURL(new RegExp(`infraEnv=.*${R650}`));
  await expect(page).toHaveURL(new RegExp(`infraEnv=.*${UNLABELLED}`));
});

test.describe("Finding an InfraEnv", () => {
  const search = (page: Page) => page.getByTestId("infra-env-choices").getByRole("searchbox", { name: "Find an InfraEnv" });
  const found = (page: Page) => page.getByTestId("infra-env-choices").locator("[role=checkbox]");

  test("finds each word of the name, in any order, in the picker and the pools' search", async ({ page }) => {
    await setUpInventory(page);
    await go(page, `/inventory?mce=${SITE1_A}`);
    await page.getByTestId("infra-env-picker").click();
    await search(page).fill("az1 R650");
    await expect(found(page)).toHaveCount(1);
    await expect(found(page)).toHaveAttribute("data-infra-env", R650);
    await page.keyboard.press("Escape");

    await page.getByRole("searchbox", { name: "Search the pools by name" }).fill("r650 az1");
    await expect(page.locator(`section[data-mce="${SITE1_A}"] tr[data-pool]`)).toHaveCount(1);
    await expect(page.locator(`section[data-mce="${SITE1_A}"] tr[data-pool="${R650}"]`)).toBeVisible();
  });

  test("one this MCE lacks is offered on its MCE; a click shows that MCE with it picked", async ({ page }) => {
    await setUpInventory(page);
    await go(page, `/inventory?mce=${SITE1_A}`);
    await page.getByTestId("infra-env-picker").click();
    await search(page).fill("r760 az1");
    await expect(page.getByTestId("infra-env-choices")).toContainText("No InfraEnv on this MCE matches.");
    const elsewhere = page.getByTestId("infra-env-elsewhere").getByRole("button", { name: `${SITE1_B_POOL} on ${SITE1_B}: show it` });
    await elsewhere.click();
    await expect(page.getByTestId("mce-panel")).toHaveAttribute("data-mce", SITE1_B);
    await expect(page).toHaveURL(new RegExp(`mce=${SITE1_B}.*infraEnv=${SITE1_B_POOL}`));
    await expect(search(page)).toHaveValue("");
  });

  test("Enter takes the first found on another MCE; the pools' search offers it under the empty table", async ({ page }) => {
    await setUpInventory(page);
    await go(page, `/inventory?mce=${SITE1_A}`);
    await page.getByTestId("infra-env-picker").click();
    await search(page).fill("r760");
    await search(page).press("Enter");
    await expect(page.getByTestId("mce-panel")).toHaveAttribute("data-mce", SITE1_B);
    await page.keyboard.press("Escape");

    await go(page, `/inventory?mce=${SITE1_A}`);
    await page.getByRole("searchbox", { name: "Search the pools by name" }).fill("r760");
    await page.getByTestId("pools-none-shown").getByTestId("pools-elsewhere").click();
    await expect(page.getByTestId("mce-panel")).toHaveAttribute("data-mce", SITE1_B);
    await expect(page.locator(`section[data-mce="${SITE1_B}"] tr[data-pool="${SITE1_B_POOL}"]`)).toBeVisible();
  });
});
