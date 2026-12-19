/**
 * The change freeze (mocked; ADR-0079): an admin's red button opens a freeze
 * policy's MR that waits for a second admin; while one is active a red bar
 * shows it to everyone, the writes in its scope are disabled with the freeze
 * in their hint, and Lift opens the MR that ends it. The Policies page lists
 * the freezes and the Attention card counts them. Times show in UTC here.
 */

import { test, expect, type Page } from "@playwright/test";
import { openOverview } from "../fixtures/overview";
import { asPolicy, board, freeze, HOLIDAYS, mockFreezes } from "../fixtures/freezes";
import { mockPolicies, openLark, POLICIES } from "../fixtures/policies";
import type { FreezeBoard } from "../../types";

test.use({ timezoneId: "UTC" });

const tooltip = (page: Page) => page.locator("[data-slot=tooltip-content][data-open]");

const SITE2 = freeze();
const SITE1 = freeze({ name: "freeze-site1", reason: "Network maintenance", sites: ["site1"] });
const WHOLE = freeze({ name: "freeze-now", reason: "Incident", sites: [], whole_platform: true });

test.describe("Change freeze", () => {
  test("the red button opens a freeze by MR, and it waits for a second admin", async ({ page }) => {
    let answer: FreezeBoard = board([]);
    let sent: Awaited<ReturnType<typeof mockFreezes>> = [];
    await openOverview(page, { before: async () => { sent = await mockFreezes(page, () => answer); } });

    await expect(page.getByTestId("freeze-bar")).toHaveCount(0);
    await page.getByTestId("freeze-button").click();
    const dialog = page.getByTestId("freeze-dialog");
    await expect(dialog.getByTestId("freeze-save")).toBeDisabled();
    await dialog.getByTestId("freeze-reason").fill("Storage incident in site2");
    await dialog.getByTestId("freeze-until").fill("2030-12-31T18:00");
    await dialog.getByRole("radio", { name: "Sites and MCEs" }).click();
    await expect(dialog.getByTestId("freeze-problem")).toHaveText("Pick a site or an MCE");
    await dialog.getByTestId("freeze-scope-picker").getByRole("button", { name: "site2", exact: true }).click();
    await dialog.getByTestId("freeze-save").click();

    await expect(dialog.getByTestId("freeze-opened")).toContainText("Waiting for a second admin");
    await expect(dialog.getByTestId("freeze-opened")).toContainText("MR !41 is open");
    expect(sent).toHaveLength(1);
    const document = sent[0].body as { metadata: { name: string }; spec: unknown };
    expect(document.metadata.name).toMatch(/^freeze-\d{8}-\d{4}$/);
    expect(document.spec).toEqual({
      freeze: { reason: "Storage incident in site2", until: "2030-12-31T18:00:00Z", scope: { sites: ["site2"], mces: [] } },
    });

    answer = board([], [{ name: document.metadata.name, action: "create", requested_by: "test-admin", iid: 41, web_url: "https://gitlab.example.com/mr/41" }]);
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.reload();
    await expect(page.getByTestId("freeze-waiting")).toHaveText("Freeze waiting for approval");
    await expect(page.getByTestId("freeze-waiting")).toHaveAttribute("href", "/approvals/day1-41");
  });

  test("while one is active, the red bar shows it to an admin, with who opened it on hover", async ({ page }) => {
    await openOverview(page, { before: () => mockFreezes(page, () => board([SITE2, HOLIDAYS])) });

    const bar = page.getByTestId("freeze-bar");
    await expect(bar).toContainText("Changes frozen until Tue, Dec 31, 18:00");
    await expect(bar).toContainText("Storage incident in site2 · site2");
    await expect(page.getByTestId("freeze-lift")).toBeVisible();
    await page.getByTestId("freeze-bar-text").hover();
    const hint = tooltip(page);
    await expect(hint).toContainText("Opened by alice");
    await expect(hint).toContainText("Approved Tue, Dec 1, 00:05");
  });

  test("a viewer sees the same red bar, and no button or Lift", async ({ page }) => {
    await openOverview(page, { viewer: true, before: () => mockFreezes(page, () => board([{ ...SITE2, mces: null, last_commit_id: null }], null)) });

    await expect(page.getByTestId("freeze-bar")).toContainText("Changes frozen until Tue, Dec 31, 18:00");
    await expect(page.getByTestId("freeze-lift")).toHaveCount(0);
    await expect(page.getByTestId("freeze-button")).toHaveCount(0);
  });

  test("a write in its scope is disabled with the freeze in its hint", async ({ page }) => {
    await openLark(page, undefined, async () => { await mockFreezes(page, () => board([SITE1])); });

    await expect(page.getByTestId("cluster-edit")).toBeDisabled();
    await page.getByTestId("cluster-edit-frozen").hover();
    await expect(tooltip(page)).toContainText("Changes frozen until Tue, Dec 31, 18:00 · Network maintenance");
  });

  test("a scoped freeze leaves the platform's writes, a whole one holds them", async ({ page }) => {
    let answer = board([SITE2]);
    await openOverview(page, { before: () => mockFreezes(page, () => answer) });
    await expect(page.getByTestId("overview-new-cluster")).toBeVisible();

    answer = board([WHOLE]);
    await page.reload();
    await expect(page.getByTestId("overview-new-cluster")).toHaveCount(0);
    await page.getByTestId("overview-new-cluster-frozen").hover();
    await expect(tooltip(page)).toContainText("Changes frozen until Tue, Dec 31, 18:00 · Incident");
  });

  test("Lift opens the MR that ends it, and the bar says it waits", async ({ page }) => {
    let answer = board([SITE2]);
    let sent: Awaited<ReturnType<typeof mockFreezes>> = [];
    await openOverview(page, { before: async () => { sent = await mockFreezes(page, () => answer); } });

    await page.getByTestId("freeze-lift").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Lift freeze-site2-incident?");
    answer = board([SITE2], [{ name: SITE2.name, action: "update", requested_by: "test-admin", iid: 42, web_url: "https://gitlab.example.com/mr/42" }]);
    await dialog.getByRole("button", { name: "Open MR" }).click();
    await expect(dialog).toBeHidden();
    expect(sent).toEqual([{ path: "/api/day1/policies/freeze-site2-incident/lift", body: { last_commit_id: SITE2.last_commit_id } }]);
    await expect(page.getByTestId("freeze-lift-pending")).toHaveText("Lift waiting for approval");
    await expect(page.getByTestId("freeze-lift")).toHaveCount(0);
  });

  test("the Policies page lists the freezes, and the Attention card counts them", async ({ page }) => {
    const ended = freeze({ name: "freeze-old", reason: "Old incident", state: "ended", until: "2026-11-01T00:00:00Z" });
    const freezes = [SITE2, HOLIDAYS, ended];
    await openOverview(page, {
      path: "/policies",
      before: async () => {
        await mockPolicies(page, [...POLICIES, ...freezes.map(asPolicy)]);
        await mockFreezes(page, () => board(freezes));
      },
    });

    const section = page.getByTestId("freezes-section");
    await expect(section.getByTestId(`freeze-${SITE2.name}`)).toContainText("Active");
    await expect(section.getByTestId("freeze-freeze-holidays")).toContainText("Upcoming");
    await expect(section.getByTestId("freeze-freeze-holidays")).toContainText("Tue, Dec 24, 18:00 → Fri, Dec 27, 06:00 · whole platform");
    await expect(section.getByTestId("freeze-freeze-old")).toContainText("Ended");
    await expect(section.getByTestId("freeze-freeze-holidays-lift")).toHaveText("Cancel");
    await expect(page.getByRole("region").nth(1)).toHaveAccessibleName("Limits");

    await page.goto("/infrastructure");
    const card = page.getByTestId("attention-card");
    await expect(card.getByTestId("attention-freezes-active")).toContainText("1active freeze");
    await expect(card.getByTestId("attention-freezes-upcoming")).toContainText("1upcoming freeze");
  });
});
