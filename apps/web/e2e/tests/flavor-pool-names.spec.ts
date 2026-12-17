/**
 * A flavor's nodepool names (ADR-0075, mocked): every nodepool of a flavor is
 * a logical nodepool with a **Name**, required and unique in the flavor; its
 * NodePools on every cluster are `<node type>-<zone>-<name>`. The editor
 * stops the save for a missing or repeated name, the collapsed line starts
 * with it, the save sends it as `name_suffix`, and a flavor saved before
 * names were required asks for one at its next save. Invented names only.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import { go, injectAdminAuth, mockDashboardApis, mockMachineConfigsWithGeneric, mockMR } from "../fixtures/api-handlers";
import type { SpecDetail } from "../../types";

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** A flavor saved before names were required: one nodepool, no name. */
const OLDER: SpecDetail = {
  apiVersion: "wingman.io/v1",
  kind: "ClusterSpec",
  metadata: { name: "agent-older", description: "Saved before names", version: "1.0.0", labels: {} },
  spec: {
    day1: {
      variables: [],
      structure: { nodepools: [{}] },
      locked_paths: [],
      template: "owner: {}\n",
      values: { nodepools: [{ configs: [{ name: "nm-conf", hardware: "dell" }] }] },
    },
    day2: { addons: [] },
  },
  load_error: null,
  load_problems: [],
  warnings: ["nodepools[0].name_suffix: a flavor's nodepool needs a name (ADR-0075)"],
  last_commit_id: "aaaaaaaa11111111aaaaaaaa11111111aaaaaaaa",
};

interface Write {
  body: { spec: { day1: { values: { nodepools: Record<string, unknown>[] } } } };
}

async function open(page: Page, path: string): Promise<Write[]> {
  const writes: Write[] = [];
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day2/addons", (r) => json(r, []));
  await page.route("**/api/day1/specs/template", (r) => json(r, "# cluster-template.j2"));
  await page.route("**/api/day1/specs/template/schema**", (r) => json(r, []));
  await page.route("**/api/day1/machine-configs", (r) => json(r, mockMachineConfigsWithGeneric)); // nm-conf starts at generic
  await page.route("**/api/day1/specs", (r) => {
    if (r.request().method() !== "POST") return json(r, []);
    writes.push({ body: r.request().postDataJSON() });
    return json(r, mockMR({ repo: "specs", iid: 21 }), 201);
  });
  await page.route("**/api/day1/specs/agent-older**", (r) => {
    if (r.request().method() !== "PUT") return json(r, OLDER);
    writes.push({ body: r.request().postDataJSON() });
    return json(r, mockMR({ repo: "specs", iid: 22 }));
  });
  await go(page, path);
  return writes;
}

const nameField = (page: Page, index: number) => page.getByTestId(`nodepool-${index}-pool-name`);
const problemsAt = (page: Page, index: number) => page.locator(`[data-field="nodepools[${index}].name_suffix"]`);

test.describe("A flavor's nodepool names (ADR-0075)", () => {
  test("a nodepool needs a name, unique in the flavor, and the save sends it", async ({ page }) => {
    const writes = await open(page, "/specs/new");
    await page.getByTestId("spec-name-input").fill("solr");

    await expect(problemsAt(page, 0)).toContainText("Give the nodepool a name, like primary");
    await nameField(page, 0).fill("primary");
    await expect(problemsAt(page, 0)).toContainText("Every cluster's NodePools of this nodepool are named <node type>-<zone>-primary.");

    await page.getByRole("button", { name: "Add nodepool" }).click();
    await nameField(page, 1).fill("primary");
    await expect(problemsAt(page, 1)).toContainText("Nodepool 1 is named primary already: each nodepool has its own name");
    await nameField(page, 1).fill("Replicas");
    await expect(problemsAt(page, 1)).toContainText("Lowercase letters, digits and '-'");
    await nameField(page, 1).fill("replicas");
    await expect(problemsAt(page, 1).getByRole("alert")).toHaveCount(0);

    await page.getByTestId("nodepool-1-toggle").click();
    await expect(page.getByTestId("nodepool-1-line")).toHaveText(/^replicas · /);

    await page.getByRole("button", { name: /review & create/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    expect(writes[0].body.spec.day1.values.nodepools.map((p) => p.name_suffix)).toEqual(["primary", "replicas"]);
  });

  test("a flavor saved before names were required asks for one at its next save", async ({ page }) => {
    const writes = await open(page, "/specs/agent-older/edit");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Edit Flavor");
    await expect(problemsAt(page, 0)).toContainText("Give the nodepool a name, like primary");
    await page.getByTestId("spec-version-input").fill("1.1.0");
    await nameField(page, 0).fill("workers");
    await page.getByRole("button", { name: /review & update/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].body.spec.day1.values.nodepools[0]).toMatchObject({ name_suffix: "workers" });
  });
});
