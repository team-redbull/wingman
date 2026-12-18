/**
 * Configs (mocked; ADR-0077): the Infrastructure workspace's list of every
 * machine config and tuning profile with what uses it, Unused only, Delete as
 * a merge request day1 may refuse, and the overview's Attention card.
 */

import { test, expect, type Page } from "@playwright/test";
import { go, injectAdminAuth, injectViewerAuth, mockDashboardApis } from "../fixtures/api-handlers";
import { CONFIGS, CONNTRACK, created, HUGEPAGES, mockConfigs, RING, RING_V1, SWIFT } from "../fixtures/configs";
import { openOverview } from "../fixtures/overview";
import { mockPolicies, POLICIES } from "../fixtures/policies";

async function openConfigs(page: Page, { path = "/configs", inUse = [] as string[] } = {}) {
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  const deleted = await mockConfigs(page, CONFIGS, inUse);
  await go(page, path);
  return deleted;
}

const row = (page: Page, path: string) => page.getByTestId(`config-${path}`);

test.describe("Configs", () => {
  test("sit in Infrastructure's sidebar with the unused count, each config with who uses it or a tag", async ({ page }) => {
    await openConfigs(page);

    const link = page.getByRole("navigation").getByRole("link", { name: /^Configs/ });
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(link.getByTestId("sidebar-count")).toHaveText("3");
    for (const group of ["Machine configs", "Network templates", "Tuning profiles"]) {
      await expect(page.getByRole("region", { name: group })).toBeVisible();
    }
    await expect(page.getByTestId(`config-${RING}-used`)).toHaveText("2 clusters · 1 flavor · 1 open MR · 1 policy · defaults");
    await expect(page.getByTestId(`config-${HUGEPAGES}-state`)).toHaveText("Unused");
    await expect(page.getByTestId(`config-${SWIFT}-state`)).toHaveText("Left by a deleted cluster");
    await expect(row(page, SWIFT)).toContainText("prod-swift-site1/tuned-pinned-irq");
    await expect(page.getByTestId(`config-${RING_V1}-replaced`)).toHaveText("replaced");
    await expect(page.getByTestId(`config-${HUGEPAGES}-changed`)).toHaveText("today");
    await expect(page.getByTestId(`config-${RING}-changed`)).toHaveText(/months ago$/);

    // One an open MR deletes links it instead of offering Delete; a used one offers none
    await expect(page.getByTestId(`config-${CONNTRACK}-deleting`)).toHaveText("Deleting · !40");
    await expect(page.getByTestId(`config-${CONNTRACK}-delete`)).toHaveCount(0);
    await expect(page.getByTestId(`config-${RING}-delete`)).toHaveCount(0);
  });

  test("Unused only, from the URL and the pills, with the search", async ({ page }) => {
    await openConfigs(page, { path: "/configs?show=unused" });

    await expect(page.getByTestId("configs-filter-unused")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-state=used]")).toHaveCount(0);
    await expect(row(page, HUGEPAGES)).toBeVisible();
    await page.getByTestId("configs-search").fill("swift");
    await expect(page.locator("li[data-state]")).toHaveCount(1);
    await page.getByTestId("configs-search").fill("");
    await page.getByTestId("configs-filter-all").click();
    await expect(page).toHaveURL(/\/configs$/);
    await expect(row(page, RING)).toBeVisible();
  });

  test("a row opens to who uses it, linked", async ({ page }) => {
    await openConfigs(page);

    await page.getByTestId(`config-${RING}-open`).click();
    const clusters = page.getByTestId(`config-${RING}-clusters`);
    await expect(clusters.getByRole("link", { name: "ocp4-prod-lark-site1" })).toHaveAttribute(
      "href",
      "/clusters/ocp4-prod-lark-site1?site=site1&mce=ocp4-prod-mce-site1-a"
    );
    await expect(clusters).toContainText("1 NodePool");
    await expect(page.getByTestId(`config-${RING}-flavors`)).toContainText("agent-gpu1.1.0, 1.0.0");
    await expect(page.getByTestId(`config-${RING}-merge-requests`).getByRole("link")).toHaveAttribute("href", "/approvals/specs-12");
    await expect(page.getByTestId(`config-${RING}-policies`).getByRole("link", { name: "ring-buffer-v1" })).toHaveAttribute("href", "/policies");
    await expect(page.getByTestId(`config-${RING}-defaults`)).toContainText("Every new nodepool starts with it");
  });

  test("Delete opens a merge request, guarded by the read", async ({ page }) => {
    const deleted = await openConfigs(page);

    await page.getByTestId(`config-${HUGEPAGES}-delete`).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Delete worker-hugepages-1g?");
    await expect(dialog.getByTestId("delete-config-facts")).toContainText("Nothing names it");
    await expect(dialog.getByTestId("delete-config-facts")).toContainText("Changed today by bob: Add 1G huge pages");
    await dialog.getByRole("button", { name: "Open MR" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Delete MR !45 opened")).toBeVisible();
    expect(deleted).toEqual([`?path=${encodeURIComponent(HUGEPAGES)}&last_commit_id=c0ffee1234567890`]);
  });

  test("a delete day1 refuses because something names the file now says what", async ({ page }) => {
    await openConfigs(page, { inUse: [HUGEPAGES] });

    await page.getByTestId(`config-${HUGEPAGES}-delete`).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Open MR" }).click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText("Not deleted: something uses it now");
    await expect(alert).toContainText("open merge request !44 in the day1 repo");
    await expect(dialog.getByRole("button", { name: "Open MR" })).toBeDisabled();
  });

  test("a left-behind profile says whose it was", async ({ page }) => {
    await openConfigs(page);

    await page.getByTestId(`config-${SWIFT}-delete`).click();
    await expect(page.getByRole("dialog").getByTestId("delete-config-facts")).toContainText("Left by prod-swift-site1");
  });

  test("New machine config starts from a Butane whose version is {OPENSHIFT_VERSION}, and opens its MR", async ({ page }) => {
    await openConfigs(page);

    await page.getByTestId("config-new").click();
    const dialog = page.getByTestId("new-config-dialog");
    await expect(dialog.getByTestId("new-config-save")).toBeDisabled();
    await dialog.getByTestId("new-config-name").fill("worker-sctp");
    await expect(dialog.getByTestId("new-config-path")).toHaveText("mc-files/worker-sctp.bu");
    const butane = dialog.getByTestId("new-config-butane");
    await expect(butane).toHaveValue(/^variant: openshift\nversion: \{OPENSHIFT_VERSION\}\nmetadata:\n {2}name: 99-worker-sctp\n/);
    await expect(dialog.getByTestId("new-config-rule-version")).toContainText("kept");
    await expect(dialog.getByTestId("new-config-save")).toBeEnabled();

    // A version that is a number is refused in plain words, and Open MR waits
    await butane.fill((await butane.inputValue()).replace("{OPENSHIFT_VERSION}", "4.18"));
    await expect(dialog.getByTestId("new-config-rule-version")).toContainText("broken");
    await expect(dialog.getByTestId("new-config-problem")).toContainText("version is 4.18: it must be exactly {OPENSHIFT_VERSION}");
    await expect(dialog.getByTestId("new-config-save")).toBeDisabled();

    await butane.fill((await butane.inputValue()).replace("version: 4.18", "version: {OPENSHIFT_VERSION}"));
    await expect(dialog.getByTestId("new-config-save")).toBeEnabled();
    created.length = 0;
    await dialog.getByTestId("new-config-save").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Config MR !46 opened")).toBeVisible();
    expect(created).toEqual([{ name: "worker-sctp", butane: expect.stringContaining("version: {OPENSHIFT_VERSION}") }]);
  });

  test("New machine config says a name is taken", async ({ page }) => {
    await openConfigs(page);

    await page.getByTestId("config-new").click();
    const dialog = page.getByTestId("new-config-dialog");
    await dialog.getByTestId("new-config-name").fill("nic-ring-buffer");
    await expect(dialog.getByTestId("new-config-name-problem")).toHaveText(`Taken: ${RING}`);
    await expect(dialog.getByTestId("new-config-save")).toBeDisabled();
  });

  test("the Infrastructure overview's Attention card counts what wants an admin, linked", async ({ page }) => {
    const done = { ...POLICIES[0], name: "ring-buffer-v1", retirement: { done: true, files: [RING_V1] } };
    await openOverview(page, { path: "/infrastructure", before: async () => Promise.all([mockConfigs(page), mockPolicies(page, [...POLICIES, done])]) });

    const card = page.getByTestId("attention-card");
    await expect(card.getByTestId("attention-unused-configs")).toContainText("3unused configs");
    await expect(card.getByTestId("attention-unused-configs").getByRole("link")).toHaveAttribute("href", "/configs?show=unused");
    await expect(card.getByTestId("attention-mces-over")).toContainText("1MCE over a server limit");
    await expect(card.getByTestId("attention-replacements-done")).toContainText("1replacement done");
    await expect(card.getByTestId("attention-replacements-overdue")).toContainText("1overdue replacement");
    await card.getByTestId("attention-unused-configs").getByRole("link").click();
    await expect(page).toHaveURL(/\/configs\?show=unused$/);
    await expect(page.getByTestId("configs-filter-unused")).toHaveAttribute("aria-pressed", "true");
  });

  test("the Attention card says so when nothing needs an admin", async ({ page }) => {
    await openOverview(page, { path: "/infrastructure" });

    await expect(page.getByTestId("attention-none")).toHaveText("Nothing needs you.");
    await expect(page.getByTestId("sidebar-count")).toHaveCount(0);
  });

  test("a viewer reads none", async ({ page }) => {
    await injectAdminAuth(page);
    await injectViewerAuth(page);
    await mockDashboardApis(page);
    const reads: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/api/day1/configs")) reads.push(r.url()); });
    await go(page, "/configs");

    await expect(page.getByTestId("admins-only")).toBeVisible();
    expect(reads).toEqual([]);
  });
});
