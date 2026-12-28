/**
 * Create MCE (mocked; ADR-0082): the site and the lifecycle make the name,
 * the button says the name it creates, and it is sent once. Its values start
 * as another MCE's of the site, as fields or as the file. Off here, too
 * long a name, bad values, a freeze or no answer each hold it with the
 * reason. The creates running, and those ended in the last day, show above
 * the list with their step, who asked, how long and their merge request.
 */

import { test, expect, type Page } from "@playwright/test";
import { fulfillProblem, go, injectAdminAuth, json, mockDashboardApis } from "../fixtures/api-handlers";
import { board, freeze, mockFreezes } from "../fixtures/freezes";
import { SITE1_A } from "../fixtures/inventory";
import { NEW_MCE, createRun, mceRuns, mockMceRuns, mockMceValues, nodeRun } from "../fixtures/mce-runs";
import { MCES } from "../fixtures/overview";
import type { MceRuns } from "../../types";

const LONG_SITE = "a-long-site-name";
const NOW = new Date("2026-12-24T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const dialog = (page: Page) => page.getByTestId("create-mce-dialog");
const submit = (page: Page) => page.getByTestId("create-mce-submit");
const name = (page: Page) => page.getByTestId("create-mce-name");
const values = (page: Page) => page.getByTestId("create-mce-values");
const row = (page: Page, key: string) => page.getByTestId(`create-mce-value-${key}`);
const field = (page: Page, key: string) => row(page, key).getByRole("textbox");

/** Sign in with day1's MCEs: site1's two Customer MCEs (a, b) and az1 seed, site2's one (a); site3 has none. */
async function open(page: Page, read: () => MceRuns = () => mceRuns(), options: Parameters<typeof mockMceRuns>[2] = {}) {
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/mces", (route) => json(route, MCES));
  await page.route("**/api/day1/sites", (route) => json(route, ["site1", "site2", "site3", LONG_SITE]));
  const starts = await mockMceRuns(page, read, options);
  return starts;
}

async function openDialog(page: Page) {
  await go(page, "/mces");
  await page.getByTestId("create-mce").click();
  await expect(dialog(page)).toBeVisible();
}

async function chooseSite(page: Page, site: string) {
  await page.getByTestId("create-mce-site").click();
  await page.getByRole("option", { name: site, exact: true }).click();
}

test.describe("Create MCE", () => {
  test("names the next free letter, says what it does, and sends it once", async ({ page }) => {
    let runs = mceRuns();
    const starts = await open(page, () => runs);
    await openDialog(page);

    await expect(dialog(page)).toContainText("Installs it on vSphere, then opens a merge request that a person merges.");
    await expect(name(page)).toHaveText("ocp4-prod-mce-<site>-<id>");
    await expect(submit(page)).toBeDisabled();

    await chooseSite(page, "site1");
    await expect(name(page)).toHaveText("ocp4-prod-mce-site1-c");
    await expect(page.getByTestId("create-mce-profile")).toHaveText("Its OpenShift version and sizes come from site1's profile.");
    await dialog(page).getByRole("radio", { name: "test" }).click();
    await expect(name(page)).toHaveText("ocp4-test-mce-site1-c");
    await chooseSite(page, "site3");
    await expect(name(page)).toHaveText("ocp4-test-mce-site3-a");
    await chooseSite(page, "site1");
    await dialog(page).getByRole("radio", { name: "prod" }).click();

    runs = mceRuns([createRun({ phase: "allocating-segment" })]);
    await expect(submit(page)).toHaveText(`Create ${NEW_MCE}`);
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByText(`Creating ${NEW_MCE}`)).toBeVisible();
    expect(starts).toEqual([{ path: "/api/day1/sites/site1/mces", body: { name: NEW_MCE } }]);
    await expect(page.getByTestId("mce-create-step")).toHaveText("Allocating segment");

    // Its letter is taken while it runs, though day1 has no folder of it yet
    await page.getByTestId("create-mce").click();
    await chooseSite(page, "site1");
    await expect(name(page)).toHaveText("ocp4-prod-mce-site1-d");
  });

  test("its values start as another MCE's of the site, under the new name, and are edited as fields", async ({ page }) => {
    const starts = await open(page);
    await mockMceValues(page);
    await openDialog(page);
    await expect(values(page)).toHaveCount(0);
    await chooseSite(page, "site1");

    await expect(page.getByTestId("create-mce-values-from")).toContainText(SITE1_A);
    await expect(field(page, "certificate.mceName")).toHaveValue(NEW_MCE);
    await expect(field(page, "dns.zone")).toHaveValue("example.internal");
    // The site's MCEs disagree on the version alone
    await expect(row(page, "mastertag").getByRole("button", { name: "Check mastertag" }))
      .toHaveAccessibleDescription("Also at site1: 4.17.58-x86_64 (ocp4-prod-mce-site1-b)");
    await expect(page.getByTestId("create-mce-value-look")).toHaveCount(1);

    await field(page, "mastertag").fill("4.17.58-x86_64");
    await dialog(page).getByRole("switch", { name: "disableProxy" }).click();
    await row(page, "dns.zone").getByRole("button", { name: "Remove dns.zone" }).click();
    await expect(row(page, "dns.zone")).toHaveCount(0);

    // Another MCE's key, with what it is there; then one no MCE sets, which is marked
    await page.getByTestId("create-mce-value-add").click();
    await page.getByRole("option", { name: /^extraImageRegistries/ }).click();
    await expect(field(page, "extraImageRegistries")).toHaveValue("[registry-dr.example.internal]");
    await page.getByTestId("create-mce-value-add").click();
    await page.getByPlaceholder("Search or type a key…").fill("etcd.size");
    await page.getByRole("option", { name: /^etcd\.size/ }).click();
    await field(page, "etcd.size").fill("20Gi");
    await expect(row(page, "etcd.size").getByRole("button", { name: "Check etcd.size" })).toHaveAccessibleDescription("No other MCE sets it.");

    // The edits stay and the name in them follows the choices
    await dialog(page).getByRole("radio", { name: "test" }).click();
    await expect(field(page, "certificate.mceName")).toHaveValue("ocp4-test-mce-site1-c");
    await expect(field(page, "etcd.size")).toHaveValue("20Gi");
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts).toEqual([{
      path: "/api/day1/sites/site1/mces",
      body: {
        name: "ocp4-test-mce-site1-c",
        values: [
          "mastertag: 4.17.58-x86_64", "certificate:", "  mceName: ocp4-test-mce-site1-c", "disableProxy: false",
          "extraImageRegistries:", "  - registry-dr.example.internal", "etcd:", "  size: 20Gi", "",
        ].join("\n"),
      },
    }]);
  });

  test("they are the file itself in YAML, which must be a mapping; another site starts again", async ({ page }) => {
    const starts = await open(page);
    await mockMceValues(page);
    await openDialog(page);
    await chooseSite(page, "site1");
    const view = page.getByTestId("create-mce-values-view");
    await view.getByRole("radio", { name: "YAML" }).click();
    const yaml = page.getByTestId("create-mce-values-yaml");
    await expect(yaml).toHaveValue(new RegExp(`mceName: ${NEW_MCE}\n`));

    await yaml.fill("- a list");
    await expect(page.getByTestId("create-mce-problem")).toHaveText("A values file must be a mapping (key: value)");
    await expect(submit(page)).toBeDisabled();
    // What does not parse has no fields
    await view.getByRole("radio", { name: "Form" }).click();
    await expect(yaml).toHaveValue("- a list");

    await chooseSite(page, "site2");
    await expect(page.getByTestId("create-mce-problem")).toHaveCount(0);
    await expect(field(page, "dns.site")).toHaveValue("site2");
    await view.getByRole("radio", { name: "YAML" }).click();
    await yaml.fill("# Kept as typed\nmastertag: 4.20.44-x86_64\n");
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts).toEqual([
      { path: "/api/day1/sites/site2/mces", body: { name: "ocp4-prod-mce-site2-b", values: "# Kept as typed\nmastertag: 4.20.44-x86_64\n" } },
    ]);
  });

  test("a list that does not parse holds Create", async ({ page }) => {
    const starts = await open(page);
    await mockMceValues(page);
    await openDialog(page);
    await chooseSite(page, "site1");
    await page.getByTestId("create-mce-values-from").click();
    await page.getByRole("option", { name: "ocp4-prod-mce-site1-b" }).click();
    await field(page, "extraImageRegistries").fill("[registry");
    await expect(row(page, "extraImageRegistries")).toContainText("Invalid YAML");
    await submit(page).click();
    await expect(dialog(page)).toBeVisible();
    expect(starts).toEqual([]);

    // Empty: the site's and the platform's values alone, so no file is sent
    await page.getByTestId("create-mce-values-from").click();
    await page.getByRole("option", { name: "Empty" }).click();
    await expect(page.getByTestId("create-mce-values-empty")).toHaveText("Only site1's and the platform's values apply.");
    await submit(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts).toEqual([{ path: "/api/day1/sites/site1/mces", body: { name: NEW_MCE } }]);
  });

  test("values that could not be read are said, never taken for none", async ({ page }) => {
    await open(page);
    let answer = () => {};
    const held = new Promise<void>((resolve) => { answer = resolve; });
    await mockMceValues(page, async (route) => {
      await held;
      await fulfillProblem(route, 502, "DEPENDENCY_UNAVAILABLE", "GitLab did not answer.");
    });
    await openDialog(page);
    await chooseSite(page, "site1");
    // Not known yet: an empty file is not sent in its place
    await expect(page.getByTestId("create-mce-values-reading")).toBeVisible();
    await expect(submit(page)).toBeDisabled();
    answer();
    await expect(page.getByTestId("create-mce-values-unread")).toHaveText("Not filled in: the other MCEs' values could not be read. GitLab did not answer.");
    await expect(submit(page)).toBeEnabled();
  });

  test("a name longer than the workflow takes is refused, with why", async ({ page }) => {
    await open(page);
    await openDialog(page);
    await chooseSite(page, LONG_SITE);
    await expect(page.getByTestId("create-mce-problem")).toHaveText(/^\d\d characters; the workflow takes at most 27, so this site's name is too long\.$/);
    await expect(submit(page)).toBeDisabled();
  });

  test("where it is off the dialog opens and says why", async ({ page }) => {
    const detail = "Creating MCEs is off in this deployment (DAY1_CREATE_MCES=false).";
    const starts = await open(page, () => mceRuns([], { create: { available: false, detail } }));
    await openDialog(page);
    await chooseSite(page, "site1");
    await expect(page.getByTestId("create-mce-unavailable")).toHaveText(detail);
    await expect(submit(page)).toBeDisabled();
    await expect(submit(page)).toHaveAccessibleDescription(detail);
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts).toEqual([]);
  });

  test("with no answer it never offers a blind retry", async ({ page }) => {
    const starts = await open(page, () => mceRuns(), {
      start: (route) => fulfillProblem(route, 502, "AMBIGUOUS_WRITE", "The orchestrator did not answer: the create may have started."),
    });
    await openDialog(page);
    await chooseSite(page, "site1");
    await submit(page).click();

    await expect(page.getByTestId("create-mce-error")).toContainText("No answer: it may have started. Look at the creates above the list before sending again.");
    await expect(submit(page)).toBeDisabled();
    await expect(name(page)).toHaveText(NEW_MCE);
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(starts).toHaveLength(1);
  });

  test("a refusal keeps the form, so it can be put right", async ({ page }) => {
    await open(page, () => mceRuns(), {
      start: (route) => fulfillProblem(route, 422, "VALIDATION_ERROR", "values: 'mastertag' is not a string"),
    });
    await openDialog(page);
    await chooseSite(page, "site1");
    await submit(page).click();
    await expect(page.getByTestId("create-mce-error")).toContainText("Not started.");
    await expect(page.getByTestId("create-mce-error")).toContainText("values: 'mastertag' is not a string");
    await expect(submit(page)).toBeEnabled();
  });

  test("a whole freeze holds the button, a site's its Create", async ({ page }) => {
    let answer = board([freeze({ sites: ["site1"], reason: "Network maintenance" })]);
    await open(page);
    await mockFreezes(page, () => answer);
    await openDialog(page);
    await chooseSite(page, "site2");
    await expect(submit(page)).toBeEnabled();
    await chooseSite(page, "site1");
    await expect(submit(page)).toBeDisabled();
    await expect(page.getByTestId("create-mce-submit-frozen")).toBeVisible();

    answer = board([freeze({ whole_platform: true, sites: [] })]);
    await page.reload();
    await expect(page.getByTestId("create-mce-frozen")).toBeVisible();
    await expect(page.getByTestId("create-mce")).toBeDisabled();
  });
});

test.describe("The creates above the list", () => {
  test("show each one's step, who asked, how long, its merge request, and a failure's error", async ({ page }) => {
    await page.clock.install({ time: NOW });
    const url = "https://gitlab.example.com/gitops-day1/platform-config/-/merge_requests/12";
    await open(page, () => mceRuns([
      createRun({ started_at: ago(112), phase: "awaiting-merge", merge_request_url: url }),
      createRun({ mce: "ocp4-prep-mce-site2-b", status: "failed", started_at: ago(300), closed_at: ago(180), error: "InstallTimeout: 2 of 6 machines never answered", requested_by: "bob" }),
      createRun({ mce: "ocp4-test-mce-site2-c", status: "completed", phase: "completed", started_at: ago(26 * 60), closed_at: ago(25 * 60) }),
      nodeRun({ started_at: ago(5) }),
    ]));
    await go(page, "/mces");

    const rows = page.getByTestId("mce-create");
    await expect(rows).toHaveCount(2); // one ended over a day ago, one is a node's
    const waiting = rows.nth(0);
    await expect(waiting).toContainText(NEW_MCE);
    await expect(waiting.getByTestId("mce-create-step")).toHaveText("Awaiting merge");
    await expect(waiting.getByTestId("mce-create-facts")).toHaveText(" · asked by alice · 1 h 52 min");
    await expect(waiting.getByRole("link", { name: "Review the merge request" })).toHaveAttribute("href", url);

    const failed = rows.nth(1);
    await expect(failed.getByTestId("mce-create-step")).toHaveText("Failed while installing");
    await expect(failed.getByTestId("mce-create-facts")).toHaveText(" · asked by bob · took 2 h, ended 3 h ago");
    await expect(failed.getByTestId("mce-create-error")).toHaveText("InstallTimeout: 2 of 6 machines never answered");
    await expect(failed.getByRole("link")).toHaveCount(0);
  });

  test("nothing shows with no create, and one line when they cannot be read", async ({ page }) => {
    await open(page);
    await go(page, "/mces");
    await expect(page.getByTestId("mce-site")).toHaveCount(2);
    await expect(page.getByTestId("mce-creates")).toHaveCount(0);

    await page.route("**/api/day1/mce-runs", (route) => fulfillProblem(route, 502, "DEPENDENCY_UNAVAILABLE", "The orchestrator did not answer."));
    await page.reload();
    await expect(page.getByTestId("mce-creates-unread")).toHaveText("The MCEs being created could not be read: The orchestrator did not answer.");
    await expect(page.getByTestId("mce-site")).toHaveCount(2);
  });
});
