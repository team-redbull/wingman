/**
 * Customer MCEs (mocked; ADR-0067): each site's Customer MCEs, no default
 * mastertag, each row opening its MCE's servers in Inventory Management (its
 * cluster count opens its clusters: clusters-mce-filter.spec.ts). Create MCE
 * is create-mce.spec.ts.
 */

import { test, expect, type Page } from "@playwright/test";
import { go, injectAdminAuth, injectViewerAuth, json, mockDashboardApis } from "../fixtures/api-handlers";
import { MCES, SITE1_A } from "../fixtures/overview";

/** Sign in (as a viewer if asked) with day1's MCEs: site1's two Customer MCEs (a, b) and az1 seed, site2's one (a). */
async function openMces(page: Page, { viewer = false } = {}) {
  await injectAdminAuth(page);
  if (viewer) await injectViewerAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/mces", (route) => json(route, MCES));
  await go(page, "/mces");
}

test.describe("Customer MCEs", () => {
  test("show each MCE's env, hub version and clusters, no default mastertag", async ({ page }) => {
    await openMces(page);

    const headers = page.getByTestId("mce-site").first().getByRole("columnheader");
    await expect(headers).toHaveText(["MCE", "Env", "Hub version", "Clusters", "Servers"]);
    await expect(page.getByText("Default mastertag")).toHaveCount(0);
  });

  test("each row opens its MCE's servers in Inventory Management", async ({ page }) => {
    await openMces(page);

    const row = page.locator(`[data-mce="${SITE1_A}"]`);
    const link = row.getByRole("link", { name: `${SITE1_A}: its servers in Inventory Management` });
    await expect(link).toHaveAttribute("href", `/inventory?mce=${SITE1_A}`);
    // Anywhere on the row but its cluster count (a link of its own): here its hub version, far from the name
    const box = (await row.boundingBox())!;
    const hub = (await row.getByRole("cell").nth(2).boundingBox())!;
    await row.click({ position: { x: hub.x - box.x + hub.width / 2, y: box.height / 2 } });
    await expect(page).toHaveURL(new RegExp(`/inventory\\?mce=${SITE1_A}$`));
  });

  test("a viewer has no Create MCE", async ({ page }) => {
    await openMces(page, { viewer: true });

    await expect(page.getByTestId("admins-only")).toBeVisible();
    await expect(page.getByTestId("create-mce")).toHaveCount(0);
  });
});
