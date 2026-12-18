/**
 * A replacement rides along with a change that rolls the NodePool anyway
 * (mocked; ADR-0076, stage c): Edit cluster's review offers each pending
 * replacement for a NodePool the edit changes as a ticked checkbox, the diff
 * and the merge request hold the ticked ones (day1 writes them), a network
 * one says its risk, and an edit of replicas alone is offered none.
 */

import { test, expect, type Page, type Request, type Route } from "@playwright/test";
import { json } from "../fixtures/api-handlers";
import { fillFile } from "../fixtures/edit-cluster";
import { LARK, LARK_YAML, openLark } from "../fixtures/policies";
import type { PolicySwaps, PolicySwapsRequest, SwapOffer } from "../../types";

const POOL = "prod-lark-site1-dell-r660-site1";
const OFFERS: SwapOffer[] = [
  { policy: "chrony-to-ntp", nodepool: 0, name: POOL, replaced: ["workers-chrony-configuration"], added: ["worker-ntp-configuration"], network: false },
  { policy: "generic-network", nodepool: 0, name: POOL, replaced: ["nm-conf-prod-lark-site1-dell"], added: ["nm-conf"], network: true },
];

/** day1's answer: the first NodePool's swaps written as asked, when the edit changed its configs. */
function answer(body: PolicySwapsRequest): PolicySwaps {
  const offers = body.content.includes("  - name: nic-ring-buffer\n") ? OFFERS : [];
  const chosen = body.chosen ?? offers.map(({ policy, nodepool }) => ({ policy, nodepool }));
  let content = body.content;
  if (offers.length && chosen.some((c) => c.policy === "chrony-to-ntp")) {
    content = content.replace("  - name: workers-chrony-configuration\n", "  - name: worker-ntp-configuration\n");
  }
  if (offers.length && chosen.some((c) => c.policy === "generic-network")) {
    content = content.replace("  - name: nm-conf-prod-lark-site1-dell\n", "  - name: nm-conf\n");
  }
  return { offers, content, flavor: null, uneditable: [] };
}

async function openWithSwaps(page: Page) {
  const asked: PolicySwapsRequest[] = [];
  await openLark(page, undefined, async () => {
    await page.route(`**/api/day1/clusters/${LARK}/policy-swaps**`, (r: Route) => {
      const body = r.request().postDataJSON() as PolicySwapsRequest;
      asked.push(body);
      return json(r, answer(body));
    });
    await page.route(`**/api/day1/clusters/${LARK}?**`, (r: Route) =>
      r.request().method() === "PATCH" ? json(r, { iid: 9, title: `[Wingman/Day1] Modify cluster ${LARK}`, repo: "day1" }) : r.fallback()
    );
  });
  await page.getByRole("button", { name: "Edit" }).click();
  return asked;
}

const CHANGED = LARK_YAML.replace("  - name: workers-chrony-configuration\n", "  - name: workers-chrony-configuration\n  - name: nic-ring-buffer\n");

test("the review offers each pending replacement for a NodePool the edit changes, ticked, and sends the ticked ones", async ({ page }) => {
  const asked = await openWithSwaps(page);
  await fillFile(page, CHANGED);
  await page.getByRole("button", { name: /review & submit/i }).click();

  const dialog = page.getByRole("dialog");
  const offers = dialog.getByTestId("swap-offers");
  await expect(offers.getByRole("checkbox")).toHaveCount(2);
  await expect(offers.getByRole("checkbox", { name: `chrony-to-ntp on ${POOL}` })).toBeChecked();
  await expect(offers.getByRole("checkbox", { name: `generic-network on ${POOL}` })).toBeChecked();
  await expect(dialog.getByTestId("swap-risk")).toHaveText("A template that does not fit the NICs leaves nodes without network.");
  await expect(dialog).toContainText("worker-ntp-configuration");

  await offers.getByRole("checkbox", { name: `generic-network on ${POOL}` }).click();
  await expect(dialog.getByTestId("swap-risk")).toHaveCount(0);
  await expect.poll(() => asked.at(-1)?.chosen).toEqual([{ policy: "chrony-to-ntp", nodepool: 0 }]);

  const patch = page.waitForRequest((req: Request) => req.method() === "PATCH");
  await dialog.getByRole("button", { name: /confirm/i }).click();
  const sent = (await patch).postDataJSON();
  expect(sent.updated_yaml).toBe(CHANGED.replace("  - name: workers-chrony-configuration\n", "  - name: worker-ntp-configuration\n"));
  expect(sent.change_summary).toBe(`Modify cluster ${LARK} via Wingman, with chrony-to-ntp on ${POOL}`);
});

test("an edit of replicas alone is offered no replacement", async ({ page }) => {
  await openWithSwaps(page);
  const grown = LARK_YAML.replace("replicas: 6", "replicas: 5");
  await fillFile(page, grown);
  await page.getByRole("button", { name: /review & submit/i }).click();

  const patch = page.waitForRequest((req: Request) => req.method() === "PATCH");
  await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();
  expect((await patch).postDataJSON().updated_yaml).toBe(grown);
  await expect(page.getByTestId("swap-offers")).toHaveCount(0);
});
