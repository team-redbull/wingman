/**
 * Limits on the pages they limit (mocked; ADR-0076, stage b): a cluster over
 * a node limit says so quietly under its header (`46 / 40 nodes`), an edit
 * that grows it is refused naming the policy, and Customer MCEs marks an MCE
 * over its server limit (`23 / 20 servers`).
 */

import { test, expect, type Request } from "@playwright/test";
import { fulfillProblem, go, injectAdminAuth, json, mockDashboardApis } from "../fixtures/api-handlers";
import { fillFile } from "../fixtures/edit-cluster";
import { MCES, SITE1_A as OVERVIEW_SITE1_A } from "../fixtures/overview";
import { LARK, LARK_POLICIES, LARK_YAML, mockPolicies, openLark, POLICIES, SITE1_A } from "../fixtures/policies";

const REFUSAL = "policy max-nodes-per-cluster: cluster ocp4-prod-lark-site1 would have 47 nodes (it has 46), over the maximum of 40";

test.describe("A cluster over a node limit", () => {
  test("says its nodes against the limit, quietly, with the rule in the hint", async ({ page }) => {
    await openLark(page);

    const over = page.getByTestId("cluster-policies-over");
    await expect(over).toHaveText("46 / 40 nodes");
    await expect(over).toHaveAccessibleDescription(/^Over max-nodes-per-cluster \(40\): kept, and it cannot grow\./);
  });

  test("says nothing while within every limit", async ({ page }) => {
    await openLark(page, { ...LARK_POLICIES, nodes: 12, limits: [{ policy: "max-nodes-per-cluster", max: 40, over: false }] });

    await expect(page.getByRole("heading", { name: LARK })).toBeVisible();
    await expect(page.getByTestId("cluster-policies")).toHaveCount(0);
  });

  test("an edit that grows it is refused, naming the policy", async ({ page }) => {
    await openLark(page, LARK_POLICIES, async () => {
      await page.route(`**/api/day1/clusters/${LARK}?**`, (r) =>
        r.request().method() === "PATCH"
          ? fulfillProblem(r, 422, "VALIDATION_ERROR", `cluster ${LARK} would grow over a limit policy`, { problems: [REFUSAL] })
          : r.fallback()
      );
    });

    await page.getByRole("button", { name: "Edit" }).click();
    await fillFile(page, LARK_YAML.replace("replicas: 6", "replicas: 7"));
    const patch = page.waitForRequest((req: Request) => req.method() === "PATCH");
    await page.getByRole("button", { name: /review & submit/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();
    await patch;
    await expect(page.getByText(REFUSAL)).toBeVisible();
  });
});

test("Customer MCEs marks an MCE over its server limit", async ({ page }) => {
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/mces", (route) => json(route, MCES));
  await mockPolicies(page, POLICIES);
  await go(page, "/mces");

  expect(OVERVIEW_SITE1_A).toBe(SITE1_A);
  const row = page.locator(`[data-mce="${SITE1_A}"]`);
  await expect(row.getByTestId("mce-over-limit")).toHaveText("23 / 20 servers");
  await expect(page.getByTestId("mce-over-limit")).toHaveCount(1);
});
