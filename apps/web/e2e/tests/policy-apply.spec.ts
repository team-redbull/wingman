/**
 * A replacement still pending on a cluster, and Apply (mocked; ADR-0076,
 * stage d): one quiet line per replacement under the cluster's header
 * (`a → b pending · Apply`, `overdue` past its deadline); Apply confirms the
 * NodePools that roll and opens the cluster's own merge request; a network
 * one says its risk; a flavor cluster names its flavor instead of Apply.
 */

import { test, expect, type Request, type Route } from "@playwright/test";
import { json, mockMR } from "../fixtures/api-handlers";
import { LARK, LARK_POLICIES, openLark } from "../fixtures/policies";
import type { ClusterPolicies, PendingSwap } from "../../types";

const POOLS = ["prod-lark-site1-dell-r660-site1", "prod-lark-site1-dell-r760-site1"];
const offer = (policy: string, nodepool: number, replaced: string, added: string, network = false) =>
  ({ policy, nodepool, name: POOLS[nodepool], replaced: [replaced], added: [added], network });

const CHRONY: PendingSwap = {
  policy: "chrony-to-ntp",
  source: "workers-chrony-configuration",
  target: "worker-ntp-configuration",
  deadline: "2027-03-31",
  overdue: false,
  network: false,
  nodepools: [0, 1].map((i) => offer("chrony-to-ntp", i, "workers-chrony-configuration", "worker-ntp-configuration")),
};
const NETWORK: PendingSwap = {
  policy: "generic-network",
  source: "dell, dell-data, cisco",
  target: "generic",
  deadline: "2026-06-30",
  overdue: true,
  network: true,
  nodepools: [offer("generic-network", 0, "nm-conf-prod-lark-site1-dell", "nm-conf", true)],
};
const WITH_PENDING: ClusterPolicies = { ...LARK_POLICIES, pending: [CHRONY, NETWORK], flavor: null };

test("a pending replacement is one quiet line, overdue past its deadline", async ({ page }) => {
  await openLark(page, WITH_PENDING);

  const chrony = page.getByTestId("cluster-pending-chrony-to-ntp");
  await expect(chrony).toContainText("workers-chrony-configuration → worker-ntp-configuration");
  await expect(page.getByTestId("cluster-pending-chrony-to-ntp-state")).toHaveText("pending");
  await expect(page.getByTestId("cluster-pending-generic-network-state")).toHaveText("overdue");
  await expect(page.getByTestId("cluster-pending-chrony-to-ntp-apply")).toHaveText("Apply");
});

test("Apply confirms the NodePools that roll and opens the cluster's own MR", async ({ page }) => {
  await openLark(page, WITH_PENDING, async () => {
    await page.route(`**/api/day1/clusters/${LARK}/policies/*/apply**`, (r: Route) =>
      json(r, mockMR({ iid: 41, title: `[Wingman/Day1] Modify cluster ${LARK} to policy chrony-to-ntp` }), 201)
    );
  });

  await page.getByTestId("cluster-pending-chrony-to-ntp-apply").click();
  const dialog = page.getByTestId("apply-dialog");
  await expect(dialog).toContainText(POOLS[0]);
  await expect(dialog).toContainText(POOLS[1]);
  await expect(page.getByTestId("apply-risk")).toHaveCount(0);
  const post = page.waitForRequest((req: Request) => req.method() === "POST" && req.url().includes("/apply"));
  await page.getByRole("button", { name: "Open MR" }).click();
  const sent = await post;
  expect(new URL(sent.url()).pathname).toBe(`/api/day1/clusters/${LARK}/policies/chrony-to-ntp/apply`);
  expect(sent.postDataJSON()).toEqual({ last_commit_id: "0c904bfafde4c4ed24416190ea224ee25cdcf738" });
  await expect(page.getByText("Apply MR !41 opened")).toBeVisible();
});

test("a network replacement's Apply says its risk", async ({ page }) => {
  await openLark(page, WITH_PENDING);

  await page.getByTestId("cluster-pending-generic-network-apply").click();
  await expect(page.getByTestId("apply-risk")).toContainText("leaves nodes without network");
});

test("a flavor cluster names its flavor instead of Apply", async ({ page }) => {
  await openLark(page, { ...WITH_PENDING, flavor: "agent-standard" });

  await expect(page.getByTestId("cluster-pending-chrony-to-ntp-flavor")).toHaveAttribute("href", "/specs/agent-standard");
  await expect(page.getByTestId("cluster-pending-chrony-to-ntp-apply")).toHaveCount(0);
});
