/**
 * Policies (mocked; ADR-0076): the Infrastructure workspace's page of the
 * platform's limits and replacements, what each finds today, and New policy,
 * Edit and Remove, each opening a merge request. A viewer has none.
 */

import { test, expect, type Page } from "@playwright/test";
import { go, injectAdminAuth, injectViewerAuth, json, mockDashboardApis, mockMachineConfigs, mockMR } from "../fixtures/api-handlers";
import { LARK, mockPolicies, POLICIES, SITE1_A } from "../fixtures/policies";

const CATALOG = {
  ...mockMachineConfigs,
  static_configs: [...mockMachineConfigs.static_configs, { name: "worker-ntp-configuration", folder: "", path: "mc-files/worker-ntp-configuration.bu" }],
  hardware_types: [{ name: "generic", template: "mc-files/templates/nm-conf-template.bu", generic: true }, ...mockMachineConfigs.hardware_types],
};

async function openPolicies(page: Page, { viewer = false } = {}) {
  await injectAdminAuth(page);
  if (viewer) await injectViewerAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/machine-configs", (route) => json(route, CATALOG));
  const sent = await mockPolicies(page);
  await go(page, "/policies");
  return sent;
}

async function pick(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("option")).toHaveCount(0);
}

test.describe("Policies", () => {
  test("sit in Infrastructure's sidebar, limits then replacements, each with what it finds", async ({ page }) => {
    await openPolicies(page);

    await expect(page.getByRole("navigation").getByRole("link", { name: "Policies" })).toHaveAttribute("aria-current", "page");
    const groups = page.getByRole("region");
    await expect(groups.nth(0)).toHaveAccessibleName("Limits");
    await expect(groups.nth(1)).toHaveAccessibleName("Replacements");
    await expect(page.getByTestId("policy-max-nodes-per-cluster-status")).toHaveText("none over");
    await expect(page.getByTestId("policy-max-servers-per-mce-status")).toHaveText("1 over");
    await expect(page.getByTestId("policy-chrony-to-ntp-status")).toHaveText("2 clusters left");
    await expect(page.getByTestId("policy-chrony-to-ntp-deadline")).toHaveText("by 2027-03-31");
    await expect(page.getByTestId("policy-generic-network-deadline")).toHaveText("overdue");
  });

  test("open to who is over or still on the old config, linked", async ({ page }) => {
    await openPolicies(page);

    await page.getByTestId("policy-max-servers-per-mce-open").click();
    const over = page.getByTestId("policy-max-servers-per-mce-over");
    await expect(over.getByRole("link", { name: SITE1_A })).toHaveAttribute("href", `/inventory?mce=${SITE1_A}`);
    await expect(over).toContainText("23 / 20");

    await page.getByTestId("policy-chrony-to-ntp-open").click();
    const clusters = page.getByTestId("policy-chrony-to-ntp-clusters");
    await expect(clusters.getByRole("link", { name: LARK })).toBeVisible();
    await expect(clusters).toContainText("via agent-standard");
    await expect(page.getByTestId("policy-chrony-to-ntp-flavors").getByRole("link", { name: "agent-standard" })).toHaveAttribute("href", "/specs/agent-standard");
  });

  test("New policy: a limit previews who is over today and opens its MR", async ({ page }) => {
    const sent = await openPolicies(page);

    await page.getByTestId("policy-new").click();
    const dialog = page.getByTestId("policy-dialog");
    await expect(dialog.getByTestId("policy-save")).toBeDisabled();
    await dialog.getByTestId("policy-name").fill("fewer-nodes");
    await dialog.getByTestId("policy-max").fill("40");
    await expect(dialog.getByTestId("policy-preview-effect")).toHaveText("1 cluster is over 40 today: kept, and it cannot grow.");
    await expect(dialog.getByTestId("policy-preview-names")).toContainText(`${LARK} 46`);

    await dialog.getByRole("radio", { name: "MCE servers" }).click();
    await dialog.getByTestId("policy-max").fill("240");
    await expect(dialog.getByTestId("policy-preview-effect")).toHaveText("No MCE is over 240 today.");

    await dialog.getByTestId("policy-save").click();
    await expect(dialog).toBeHidden();
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/api/day1/policies",
        body: { apiVersion: "wingman.io/v1", kind: "Policy", metadata: { name: "fewer-nodes" }, spec: { limit: { measure: "mce-servers", max: 240 } } },
      },
    ]);
  });

  test("New policy: a replacement picks from mc-files, names the flavors that list it, and refuses a name in use", async ({ page }) => {
    const sent = await openPolicies(page);

    await page.getByTestId("policy-new").click();
    const dialog = page.getByTestId("policy-dialog");
    await dialog.getByRole("radio", { name: "Replacement" }).click();
    await dialog.getByTestId("policy-name").fill("chrony-to-ntp");
    await pick(page, "policy-from", "workers-chrony-configuration");
    await pick(page, "policy-to", "worker-ntp-configuration");
    await expect(dialog.getByTestId("policy-preview-effect")).toHaveText(
      "2 clusters list it today (1 through its flavor): each swaps it with its next change that rolls the NodePool."
    );
    await expect(dialog.getByTestId("policy-preview-flavors")).toContainText("agent-standard");
    await expect(dialog.getByTestId("policy-preview-exists")).toBeVisible();
    await expect(dialog.getByTestId("policy-save")).toBeDisabled();

    await dialog.getByTestId("policy-name").fill("chrony-to-ntp-2");
    await dialog.getByTestId("policy-deadline").fill("2027-06-30");
    await expect(dialog.getByTestId("policy-preview-exists")).toHaveCount(0);
    await dialog.getByTestId("policy-save").click();
    await expect(dialog).toBeHidden();
    expect(sent[0].body).toEqual({
      apiVersion: "wingman.io/v1",
      kind: "Policy",
      metadata: { name: "chrony-to-ntp-2" },
      spec: { replace: { machineConfig: { from: "workers-chrony-configuration", to: "worker-ntp-configuration" }, deadline: "2027-06-30" } },
    });
  });

  test("New policy: a network replacement by hardware type says its risk", async ({ page }) => {
    await openPolicies(page);

    await page.getByTestId("policy-new").click();
    const dialog = page.getByTestId("policy-dialog");
    await dialog.getByRole("radio", { name: "Replacement" }).click();
    await dialog.getByRole("radio", { name: "Network config" }).click();
    await dialog.getByTestId("policy-name").fill("generic-everywhere");
    await pick(page, "policy-to-hardware", "generic");
    await dialog.getByTestId("policy-from-hardware").getByRole("button", { name: "dell", exact: true }).click();
    await dialog.getByTestId("policy-from-hardware").getByRole("button", { name: "cisco" }).click();
    await expect(dialog.getByTestId("policy-preview-risk")).toContainText("leaves nodes without network");
    await expect(dialog.getByTestId("policy-save")).toBeEnabled();
  });

  test("Edit sends the change guarded by its read; Remove asks first", async ({ page }) => {
    const sent = await openPolicies(page);

    await page.getByTestId("policy-max-nodes-per-cluster-edit").click();
    const dialog = page.getByTestId("policy-dialog");
    await expect(dialog.getByTestId("policy-name")).toBeDisabled();
    await dialog.getByTestId("policy-max").fill("30");
    await expect(dialog.getByTestId("policy-preview-effect")).toHaveText("1 cluster is over 30 today: kept, and it cannot grow.");
    await dialog.getByTestId("policy-save").click();
    await expect(dialog).toBeHidden();
    expect(sent.at(-1)?.method).toBe("PUT");
    expect(sent.at(-1)?.path).toBe("/api/day1/policies/max-nodes-per-cluster?last_commit_id=c0ffee1234567890");

    await page.getByTestId(`policy-generic-network-remove`).click();
    await page.getByRole("button", { name: "Open MR" }).click();
    await expect.poll(() => sent.at(-1)?.method).toBe("DELETE");
    expect(sent.at(-1)?.path).toBe("/api/day1/policies/generic-network?last_commit_id=c0ffee1234567890");
  });

  test("a replacement nothing uses any more is done, and Retire opens one MR with its old config (ADR-0077)", async ({ page }) => {
    await injectAdminAuth(page);
    await mockDashboardApis(page);
    await page.route("**/api/day1/machine-configs", (route) => json(route, CATALOG));
    const done = { ...POLICIES[0], name: "ring-buffer-v1", on_from: [], flavors: [], defaults: false, retirement: { done: true, files: ["mc-files/nic-ring-buffer-v1.bu"] } };
    await mockPolicies(page, [...POLICIES.map((p) => ({ ...p, retirement: p.kind === "replace" ? { done: false, files: [] } : null })), done]);
    const retired: { path: string; body: unknown }[] = [];
    await page.route("**/api/day1/policies/ring-buffer-v1/retire", (route) => {
      retired.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
      return json(route, mockMR({ iid: 33, repo: "day1", title: "[Wingman/Day1] Delete policy ring-buffer-v1" }), 201);
    });
    await go(page, "/policies");

    await expect(page.getByTestId("policy-ring-buffer-v1-status")).toHaveText("done");
    await expect(page.getByTestId("policy-chrony-to-ntp-retire")).toHaveCount(0);
    await page.getByTestId("policy-ring-buffer-v1-open").click();
    await expect(page.getByTestId("policy-ring-buffer-v1-retires")).toContainText("Retire deletes mc-files/nic-ring-buffer-v1.bu and this policy");
    await page.getByTestId("policy-ring-buffer-v1-retire").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("retire-files")).toHaveText(["mc-files/nic-ring-buffer-v1.bu", "policies/ring-buffer-v1.yaml"].join(""));
    await dialog.getByRole("button", { name: "Open MR" }).click();
    await expect(dialog).toBeHidden();
    expect(retired).toEqual([{ path: "/api/day1/policies/ring-buffer-v1/retire", body: { last_commit_id: "c0ffee1234567890" } }]);
  });

  test("a viewer has none", async ({ page }) => {
    await openPolicies(page, { viewer: true });

    await expect(page.getByTestId("admins-only")).toBeVisible();
    await expect(page.getByTestId("policy-new")).toHaveCount(0);
  });
});
