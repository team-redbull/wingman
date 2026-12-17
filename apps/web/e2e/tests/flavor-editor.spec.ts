/**
 * The flavor editor (`/specs/new`, `/specs/<name>/edit`) against the
 * flavors v2 contract (docs/notes/2026-11-08-flavors-v2-api-changes.md):
 * presets and locks saved as `spec.day1.values` and `locked_paths`, the
 * configs rule, the nodepool defaults, numeric owners, day1's 422 problems at
 * their fields, a stored flavor's warnings, the cluster-file preview of a
 * saved flavor, the node type picked from the fleet's list, and no replicas
 * (ADR-0072's and ADR-0040's 2026-12-03 amendments), and each nodepool named
 * (ADR-0075, flavor-pool-names.spec.ts). Every API is mocked here,
 * on the fixtures' names.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import { go, injectAdminAuth, mockDashboardApis, mockMachineConfigs, mockMachineConfigsWithGeneric, mockMR } from "../fixtures/api-handlers";
import { mockFleetNodeTypes, mockServerSupply, SERVER_SCAN_OFF, siteServers } from "../fixtures/node-types";
import { nameNodepools } from "../fixtures/flavor-names";
import type { ClusterSpec, CreateClusterRequest, ErrorCode, MachineConfigs, Mce, SpecDetail, TemplateField } from "../../types";

// ── Mock data ────────────────────────────────────────────────────────────────

/** The fixture template's inputs (`GET /specs/template/schema`, reserved ones left out). */
const SCHEMA: TemplateField[] = [
  { name: "owner_merkaz", type: "string", required: true, example: "1234" },
  { name: "owner_anaf", type: "string", required: true, example: "56" },
  { name: "owner_mador", type: "string", required: true, example: "7" },
  { name: "platform", type: "string", required: false, default: "" },
  {
    name: "nodepools",
    type: "list",
    required: true,
    fields: [
      { name: "infra_env", type: "string", required: true, example: "dell-r660-site1-128c-1024gb-5tb" },
      { name: "nodepool_name", type: "string", required: false, default: "" },
      { name: "replicas", type: "string", required: false, default: 2 },
      { name: "configs", type: "list", required: false, default: [], fields: [{ name: "name", type: "string", required: true }] },
      { name: "node_labels", type: "object", required: false, default: {} },
      { name: "tuning_config", type: "string", required: false, default: "" },
    ],
  },
];

/** `agent-dell` as day1 returns it: nodepool 0's configs locked, its replicas a preset from before 3.75.0. */
const AGENT_DELL: SpecDetail = {
  apiVersion: "wingman.io/v1",
  kind: "ClusterSpec",
  metadata: {
    name: "agent-dell",
    description: "One nodepool of Dell workers with the team's machine configs, locked",
    version: "1.0.0",
    labels: { platform: "agent" },
  },
  spec: {
    day1: {
      variables: [],
      structure: { nodepools: [{ configs: [{}, {}, {}] }] },
      locked_paths: ["nodepools[0].configs"],
      template: "owner:\n  merkaz: \"{{ owner_merkaz }}\"\n",
      values: {
        nodepools: [
          {
            name_suffix: "workers",
            replicas: 2,
            configs: [{ name: "nm-conf", hardware: "dell" }, { name: "workers-chrony-configuration" }, { name: "nic-ring-buffer" }],
          },
        ],
      },
    },
    day2: { addons: [] },
  },
  load_error: null,
  load_problems: [],
  warnings: [],
  last_commit_id: "aaaaaaaa11111111aaaaaaaa11111111aaaaaaaa",
};

const MCES: Mce[] = [
  {
    name: "ocp4-prod-mce-site1-a",
    site: "site1",
    env: "prod",
    letter: "a",
    follows_convention: true,
    naming_problems: [],
    default_mastertag: "4.16.27-x86_64",
    hub_version: "4.16.27-x86_64",
    cluster_count: 3,
    stray_files: [],
    problems: [],
  },
];

function problem(status: number, code: ErrorCode, detail: string, details: Record<string, unknown> = {}) {
  return {
    type: `/problems/${code.toLowerCase().replace(/_/g, "-")}`,
    title: code.replace(/_/g, " "),
    status,
    detail,
    instance: "/api/day1/specs",
    code,
    request_id: "req_e2e0000000000002",
    details,
  };
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: status >= 400 ? "application/problem+json" : "application/json",
    body: JSON.stringify(body),
  });

/** A problem panel or field message with `text` (Next's route announcer is also an alert). */
const alertWith = (page: Page, text: string | RegExp) => page.getByRole("alert").filter({ hasText: text });

/** The `data-field` wrapper of one value, by its template-input path. */
const field = (page: Page, path: string) => page.locator(`[data-field="${path}"]`);

/** The Preset/Locked control of a value, by its label. */
const lockControl = (page: Page, label: string) => page.getByRole("radiogroup", { name: `${label}: preset or locked` });

async function lock(page: Page, label: string) {
  await lockControl(page, label).getByRole("radio", { name: "Locked" }).click();
}

/** Pick an option of a Combobox by its label (an option's name also holds its description). */
async function choose(page: Page, combobox: ReturnType<Page["getByRole"]>, option: string) {
  await combobox.click();
  await page.getByRole("option").filter({ has: page.getByText(option, { exact: true }) }).click();
  // The list is a popup (role dialog) until its exit animation ends
  await expect(page.getByRole("option")).toHaveCount(0);
}

/** The posted or put spec of the next write, and the URL it went to. */
interface Write {
  body: ClusterSpec;
  url: URL;
}

/** Auth, the dashboard, the editor's reads, and `routes` (registered last, so they win). */
async function open(page: Page, path: string, routes: (page: Page) => Promise<void> = async () => {}) {
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day2/addons", (r) => json(r, []));
  await page.route("**/api/day1/specs/template", (r) => json(r, "# cluster-template.j2"));
  await page.route("**/api/day1/specs/template/schema**", (r) => json(r, SCHEMA));
  await page.route("**/api/day1/machine-configs", (r) => json(r, mockMachineConfigs));
  await page.route(/\/api\/day1\/mces(\?.*)?$/, (r) => json(r, MCES));
  await page.route("**/api/day1/mces/*/openshift-versions", (r) =>
    json(r, { mce: "ocp4-prod-mce-site1-a", versions: ["4.16.30", "4.16.27"], problems: [] })
  );
  await routes(page);
  await go(page, path);
}

/** A new flavor whose create is answered by `onPost`; the writes are collected. */
async function openNew(
  page: Page,
  onPost: (route: Route) => Promise<void> = (r) => json(r, mockMR({ repo: "specs", iid: 21 }), 201),
  catalog: MachineConfigs = mockMachineConfigs
) {
  const writes: Write[] = [];
  await open(page, "/specs/new", async (p) => {
    await p.route("**/api/day1/machine-configs", (r) => json(r, catalog));
    await p.route("**/api/day1/specs", (r) => {
      if (r.request().method() !== "POST") return json(r, []);
      writes.push({ body: r.request().postDataJSON(), url: new URL(r.request().url()) });
      return onPost(r);
    });
  });
  await expect(page.getByRole("heading", { name: "New Flavor" })).toBeVisible();
  await nameNodepools(page); // a nodepool needs a name (ADR-0075): workers
  return writes;
}

/** The every-nodepool panel's tuning switch, on by default when the panel is chosen (ADR-0061, 2026-11-16): turned off. */
async function noRuleTuning(page: Page) {
  const tuning = page.getByRole("switch", { name: "Same tuning profiles on every nodepool" });
  await tuning.click();
  await expect(tuning).not.toBeChecked();
}

async function reviewAndConfirm(page: Page, button: RegExp = /review & create/i) {
  await nameNodepools(page); // an added one: pool-<n>
  await page.getByRole("button", { name: button }).click();
  await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();
}

// ── New flavor ───────────────────────────────────────────────────────────────

test.describe("Flavor editor: the generic network config (ADR-0027, 2026-11-12)", () => {
  test("with nm-conf-template.bu, a nodepool's nm-conf starts as generic, first in the list, and is saved so", async ({ page }) => {
    const writes = await openNew(page, undefined, mockMachineConfigsWithGeneric);
    await page.getByTestId("spec-name-input").fill("agent-generic");

    const first = page.getByTestId("nodepool-0-configs");
    const picker = first.getByRole("combobox", { name: /entry 1 hardware type$/ });
    await expect(picker).toContainText("generic");
    await expect(first.getByTestId("nodepool-0-configs-entry-0-written")).toHaveText(
      "Written as nm-conf: the generic template, for any hardware"
    );
    await expect(first.getByText(/Choose the hardware type/)).toHaveCount(0);
    await picker.click();
    const generic = page.getByRole("option").first();
    await expect(generic).toContainText("generic");
    await expect(generic).toContainText("Any hardware");
    await page.keyboard.press("Escape");

    // An added nodepool starts there too, and under the rule each nodepool's hardware does
    await page.getByRole("button", { name: "Add nodepool" }).click();
    await expect(page.getByTestId("nodepool-1-configs").getByRole("combobox", { name: /entry 1 hardware type$/ })).toContainText("generic");
    await page.getByRole("radio", { name: /The same on every nodepool/ }).click();
    await expect(page.getByRole("combobox", { name: "Nodepool 2 network hardware" })).toContainText("generic");
    // Tuning is flavor-tuning.spec.ts's: off here, so the save needs no profile
    await noRuleTuning(page);

    await reviewAndConfirm(page);
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    const pools = writes[0].body.spec.day1.values?.nodepools as { configs: { name: string; hardware?: string }[] }[];
    expect(pools.map((pool) => pool.configs.find((c) => c.name === "nm-conf"))).toEqual([
      { name: "nm-conf", hardware: "generic" },
      { name: "nm-conf", hardware: "generic" },
    ]);
  });
});


test.describe("Flavor editor: a new flavor", () => {
  test("the first nodepool and every added one start with a copy of the nodepool defaults", async ({ page }) => {
    const writes = await openNew(page);
    await page.getByTestId("spec-name-input").fill("agent-new");

    const first = page.getByTestId("nodepool-0-configs");
    await expect(first.getByRole("combobox", { name: /entry 1$/ })).toContainText("nm-conf");
    await expect(first.getByRole("combobox", { name: /entry 2$/ })).toContainText("workers-chrony-configuration");
    await expect(first.getByRole("combobox", { name: /entry 3$/ })).toContainText("nic-ring-buffer");
    // A flavor's nm-conf needs a hardware type (day1 refuses it without one)
    await expect(first.getByText(/Choose the hardware type/)).toBeVisible();
    await choose(page, first.getByRole("combobox", { name: /entry 1 hardware type$/ }), "dell");

    await page.getByRole("button", { name: "Add nodepool" }).click();
    const second = page.getByTestId("nodepool-1-configs");
    await expect(second.getByRole("combobox", { name: /entry 3$/ })).toContainText("nic-ring-buffer");
    // A copy: choosing nodepool 2's hardware leaves nodepool 1's alone
    await choose(page, second.getByRole("combobox", { name: /entry 1 hardware type$/ }), "cisco");
    await expect(first.getByText("Written as nm-conf-<cluster>-dell")).toBeVisible();

    await reviewAndConfirm(page);
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    const day1 = writes[0].body.spec.day1;
    expect(day1.structure).toEqual({ nodepools: [{}, {}] });
    expect(day1.values).toEqual({
      nodepools: [
        { name_suffix: "workers", configs: [{ name: "nm-conf", hardware: "dell" }, { name: "workers-chrony-configuration" }, { name: "nic-ring-buffer" }] },
        { name_suffix: "pool-2", configs: [{ name: "nm-conf", hardware: "cisco" }, { name: "workers-chrony-configuration" }, { name: "nic-ring-buffer" }] },
      ],
    });
    expect(day1.locked_paths).toEqual([]);
  });

  test("presets and locks are saved as values and locked_paths, never immutable_paths", async ({ page }) => {
    const writes = await openNew(page);
    await page.getByTestId("spec-name-input").fill("agent-locked");

    await page.getByLabel("Merkaz", { exact: true }).fill("1234");
    await page.getByLabel("Anaf", { exact: true }).fill("0056");
    await lock(page, "Anaf");
    await expect(field(page, "owner_anaf")).toContainText("Fixed: every cluster gets exactly this value.");
    await page.getByRole("radiogroup", { name: "Platform", exact: true }).getByRole("radio", { name: "KubeVirt" }).click();
    await lock(page, "Platform");

    const pool = page.getByTestId("nodepool-0");
    await choose(page, pool.getByRole("combobox", { name: /entry 1 hardware type$/ }), "dell");
    await lock(page, "Machine configs");
    await pool.getByRole("button", { name: "Add label" }).click();
    await pool.getByLabel("Nodepool 1 node labels: key 1").fill("zone");
    await pool.getByLabel("Nodepool 1 node labels: value 1").fill("a");

    // The review lists what every cluster gets
    const locked = page.getByTestId("review-locked");
    await expect(locked).toContainText("Owner · Anaf");
    await expect(locked).toContainText("Nodepool 1 · Machine configs");
    await expect(page.getByTestId("review-presets")).toContainText("Owner · Merkaz");
    await expect(page.getByTestId("review-presets")).toContainText("zone=a");

    await reviewAndConfirm(page);
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    const day1 = writes[0].body.spec.day1 as ClusterSpec["spec"]["day1"] & { immutable_paths?: unknown };
    expect(day1).not.toHaveProperty("immutable_paths");
    expect(day1.locked_paths).toEqual(["owner_anaf", "platform", "nodepools[0].configs"]);
    expect(day1.values).toEqual({
      owner_merkaz: "1234",
      owner_anaf: "0056",
      platform: "kubevirt",
      nodepools: [
        {
          name_suffix: "workers",
          configs: [{ name: "nm-conf", hardware: "dell" }, { name: "workers-chrony-configuration" }, { name: "nic-ring-buffer" }],
          node_labels: { zone: "a" },
        },
      ],
    });
  });

  test("owners are 1 to 10 digits, a locked value needs one, and nothing is sent until both hold", async ({ page }) => {
    const writes = await openNew(page);
    await page.getByTestId("spec-name-input").fill("agent-owners");
    await choose(page, page.getByTestId("nodepool-0-configs").getByRole("combobox", { name: /entry 1 hardware type$/ }), "dell");

    const merkaz = page.getByLabel("Merkaz", { exact: true });
    await expect(merkaz).toHaveAttribute("inputmode", "numeric");
    await merkaz.fill("12a");
    await expect(field(page, "owner_merkaz")).toContainText("A number of 1 to 10 digits, like 1234");
    await lock(page, "Mador");
    await expect(field(page, "owner_mador")).toContainText("A locked value needs a value");
    // A new flavor has no saved locks, so none of them is "not enforced"
    await expect(page.getByTestId("lock-not-enforced")).toHaveCount(0);

    await page.getByRole("button", { name: /review & create/i }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(alertWith(page, "Fix these 2 before saving")).toBeVisible();
    await expect(page.getByRole("button", { name: /Flavor parts|Basics/ }).first()).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Flavor parts" }).getByLabel("2 to fix")).toBeVisible();
    expect(writes).toHaveLength(0);

    await merkaz.fill("12");
    await page.getByLabel("Mador", { exact: true }).fill("7");
    await reviewAndConfirm(page);
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    expect(writes[0].body.spec.day1.values).toMatchObject({ owner_merkaz: "12", owner_mador: "7" });
    expect(writes[0].body.spec.day1.locked_paths).toEqual(["owner_mador"]);
  });

  test("the configs rule: one list on every nodepool, each with its own hardware, locked as nodepools[*].configs", async ({ page }) => {
    const writes = await openNew(page);
    await page.getByTestId("spec-name-input").fill("agent-baseline-2");
    const pool0 = page.getByTestId("nodepool-0");
    await lock(page, "Machine configs");

    await page.getByRole("radiogroup", { name: "Machine configs and tuning profiles", exact: true }).getByRole("radio", { name: /The same on every nodepool/ }).click();
    const rule = page.getByTestId("configs-rule");
    await expect(rule).toContainText("Locked as a rule");
    await noRuleTuning(page);
    // The rule's list is the defaults; nm-conf takes each nodepool's hardware, so it has none here
    await expect(rule.getByRole("combobox", { name: /entry 1$/ })).toContainText("nm-conf");
    await expect(rule.getByRole("combobox", { name: /hardware type$/ })).toHaveCount(0);
    await choose(page, rule.getByRole("combobox", { name: /add a config$/ }), "worker-kubeletconfig-reserved");

    await choose(page, pool0.getByRole("combobox", { name: "Nodepool 1 network hardware" }), "dell");
    await page.getByRole("button", { name: "Add nodepool" }).click();
    const pool1 = page.getByTestId("nodepool-1");
    await expect(pool1).toContainText("Gets the rule's configs: nm-conf, workers-chrony-configuration, nic-ring-buffer, worker-kubeletconfig-reserved");
    // Each nodepool picks its own hardware before a save
    await nameNodepools(page);
    await page.getByRole("button", { name: /review & create/i }).click();
    await expect(field(page, "nodepools[1].configs")).toContainText("Choose this nodepool's network hardware");
    await choose(page, pool1.getByRole("combobox", { name: "Nodepool 2 network hardware" }), "dell-data");

    await reviewAndConfirm(page);
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    const day1 = writes[0].body.spec.day1;
    // The rule replaces the positional lock on nodepool 1's configs
    expect(day1.locked_paths).toEqual(["nodepools[*].configs"]);
    const statics = [{ name: "workers-chrony-configuration" }, { name: "nic-ring-buffer" }, { name: "worker-kubeletconfig-reserved" }];
    expect(day1.values).toEqual({
      nodepools: [
        { name_suffix: "workers", configs: [{ name: "nm-conf", hardware: "dell" }, ...statics] },
        { name_suffix: "pool-2", configs: [{ name: "nm-conf", hardware: "dell-data" }, ...statics] },
      ],
    });
  });

  test("the rule must list nm-conf once", async ({ page }) => {
    const writes = await openNew(page);
    await page.getByTestId("spec-name-input").fill("agent-no-network");
    await page.getByRole("radiogroup", { name: "Machine configs and tuning profiles", exact: true }).getByRole("radio", { name: /The same on every nodepool/ }).click();
    const rule = page.getByTestId("configs-rule");
    await rule.getByRole("button", { name: "Remove nm-conf (entry 1)" }).click();
    await expect(rule).toContainText("List nm-conf exactly once: every nodepool needs its own network config");
    await page.getByRole("button", { name: /review & create/i }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toHaveLength(0);
  });

  test("day1's problems are shown at their fields, and the rest at the top", async ({ page }) => {
    const problems = [
      "owner_anaf: must be a number of 1 to 10 digits, sent as a string like \"1234\" (got '5x')",
      "nodepools[0].configs[1]: no machine config 'workers-chrony-configuration' in mc-files/ (did you mean 'workers-chrony-config'?)",
      "locked_paths: platform is locked but spec.day1.values sets no value for it",
      "spec.day2.addons: addons listed twice: redbull/cluster-roles",
    ];
    await openNew(page, (r) => json(r, problem(422, "VALIDATION_ERROR", "spec 'agent-refused' cannot be saved", { problems }), 422));
    await page.getByTestId("spec-name-input").fill("agent-refused");
    await page.getByLabel("Anaf", { exact: true }).fill("56");
    await choose(page, page.getByTestId("nodepool-0-configs").getByRole("combobox", { name: /entry 1 hardware type$/ }), "dell");
    await reviewAndConfirm(page);

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(field(page, "owner_anaf")).toContainText("must be a number of 1 to 10 digits");
    await expect(page.getByTestId("nodepool-0-configs-entry-1")).toContainText("no machine config 'workers-chrony-configuration' in mc-files/");
    await expect(field(page, "platform")).toContainText("platform is locked but spec.day1.values sets no value for it");
    const top = alertWith(page, "spec 'agent-refused' cannot be saved");
    await expect(top).toContainText("spec.day2.addons: addons listed twice: redbull/cluster-roles");
    await expect(top).toContainText("3 more are shown at their fields below.");
    await expect(top).not.toContainText("owner_anaf");
  });

  test("a new flavor has no cluster-file preview yet, and says why", async ({ page }) => {
    let previews = 0;
    await openNew(page);
    await page.route("**/api/day1/clusters/preview", (r) => {
      previews++;
      return json(r, { yaml: "", path: "" });
    });
    const review = page.locator("section#review");
    await review.scrollIntoViewIfNeeded();
    await expect(review.getByTestId("flavor-yaml")).toContainText("kind: ClusterSpec");
    await review.getByRole("tab", { name: "Cluster file" }).click();
    await expect(review.getByTestId("cluster-preview-unavailable")).toContainText("once this flavor is saved");
    expect(previews).toBe(0);
  });
});

// ── Edit ─────────────────────────────────────────────────────────────────────

test.describe("Flavor editor: editing a flavor", () => {
  test("a stored flavor's warnings are shown at the top, and a lock this page cannot show can be removed", async ({ page }) => {
    const stored: SpecDetail = {
      ...AGENT_DELL,
      spec: {
        ...AGENT_DELL.spec,
        day1: {
          ...AGENT_DELL.spec.day1,
          // An old file: a lock on a field that cannot be locked, and an owner locked with no value
          locked_paths: ["nodepools[0].configs", "nodepools[0].infra_env", "owner_mador"],
        },
      },
      warnings: [
        "locked_paths: nodepools[0].infra_env cannot be locked; lockable inputs are owner_merkaz, owner_anaf, owner_mador, platform, nodepools[<i>].replicas, nodepools[<i>].configs, nodepools[<i>].node_labels",
        "locked_paths: owner_mador is locked but spec.day1.values sets no value for it",
      ],
      // A create enforces only the locks that keep the rules
      enforced_locks: ["nodepools[0].configs"],
    };
    const writes: Write[] = [];
    await open(page, "/specs/agent-dell/edit", async (p) => {
      await p.route(/\/api\/day1\/specs\/agent-dell(\?.*)?$/, (r) => {
        if (r.request().method() !== "PUT") return json(r, stored);
        writes.push({ body: r.request().postDataJSON(), url: new URL(r.request().url()) });
        return json(r, mockMR({ repo: "specs", iid: 22, title: "[Wingman/Specs] Update spec agent-dell" }));
      });
    });

    const warnings = page.getByTestId("flavor-warnings");
    await expect(warnings).toContainText("saving it unchanged would be refused");
    await expect(warnings).toContainText("nodepools[0].infra_env cannot be locked");
    const mador = field(page, "owner_mador");
    await expect(mador.getByTestId("lock-not-enforced")).toContainText(
      "Locked, but not enforced: owner_mador is locked but spec.day1.values sets no value for it"
    );
    await expect(mador).toContainText("A locked value needs a value");
    await expect(field(page, "nodepools[0].configs").getByTestId("lock-not-enforced")).toHaveCount(0);
    // Locked values load as locked: nodepool 1's configs
    await expect(lockControl(page, "Machine configs").getByRole("radio", { name: "Locked" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("nodepool-0-configs").getByRole("combobox", { name: /entry 1 hardware type$/ })).toContainText("dell");

    await warnings.getByRole("button", { name: "Remove the lock on nodepools[0].infra_env" }).click();
    await page.getByLabel("Mador", { exact: true }).fill("7");
    await page.getByTestId("spec-version-input").fill("1.1.0"); // an edit needs a new version (ADR-0044)
    await reviewAndConfirm(page, /review & update/i);

    await expect(page.getByText("Update MR !22 opened")).toBeVisible();
    expect(writes[0].url.searchParams.get("last_commit_id")).toBe(AGENT_DELL.last_commit_id);
    expect(writes[0].body.spec.day1.locked_paths).toEqual(["nodepools[0].configs", "owner_mador"]);
    // The preset replicas from before 3.75.0 are dropped by the save (ADR-0040's 2026-12-03 amendment)
    expect(writes[0].body.spec.day1.values).toEqual({ nodepools: [{ name_suffix: "workers", configs: (AGENT_DELL.spec.day1.values!.nodepools as { configs: unknown }[])[0].configs }], owner_mador: "7" });
    for (const extra of ["warnings", "enforced_locks", "last_commit_id", "load_error", "load_problems"]) {
      expect(writes[0].body).not.toHaveProperty(extra);
    }
  });

  test("a flavor that still sets replicas says so, shows none, and the save drops them", async ({ page }) => {
    const writes: Write[] = [];
    // From before 3.75.0: a preset, a lock on it and a ratio
    const legacy: SpecDetail = {
      ...AGENT_DELL,
      spec: {
        ...AGENT_DELL.spec,
        day1: { ...AGENT_DELL.spec.day1, locked_paths: ["nodepools[0].replicas", "nodepools[0].configs"], nodepool_ratio: [1] },
      },
    };
    await open(page, "/specs/agent-dell/edit", async (p) => {
      await p.route(/\/api\/day1\/specs\/agent-dell(\?.*)?$/, (r) => {
        if (r.request().method() !== "PUT") return json(r, legacy);
        writes.push({ body: r.request().postDataJSON(), url: new URL(r.request().url()) });
        return json(r, mockMR({ repo: "specs", iid: 23 }));
      });
    });
    await expect(page.getByTestId("legacy-replicas")).toHaveText(
      "This flavor still sets replicas from before 3.75.0: nodepool 1 at 2, locked; ratio 1. A flavor no longer does: each cluster sets its replicas per zone at create, starting from these. Saving drops them."
    );
    await expect(page.getByTestId("nodepool-0").getByLabel("Replicas", { exact: true })).toHaveCount(0);
    await expect(lockControl(page, "Replicas")).toHaveCount(0);
    await expect(page.getByTestId("nodepool-0-line")).not.toContainText("replica");
    await expect(page.getByTestId("review-locked")).not.toContainText("Replicas");
    // The flavor file a save proposes has none, and the review's diff shows them go
    const review = page.locator("section#review");
    await review.getByRole("tab", { name: "Flavor file" }).click();
    await expect(review.getByTestId("flavor-yaml")).not.toContainText("replicas");
    await expect(review.getByTestId("flavor-yaml")).not.toContainText("nodepool_ratio");

    await page.getByTestId("spec-version-input").fill("1.1.0");
    await page.getByRole("button", { name: /review & update/i }).click();
    await expect(page.getByRole("dialog")).toContainText("nodepool_ratio");
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();
    await expect(page.getByText("Update MR !23 opened")).toBeVisible();
    const day1 = writes[0].body.spec.day1 as ClusterSpec["spec"]["day1"] & { immutable_paths?: unknown };
    expect(day1.locked_paths).toEqual(["nodepools[0].configs"]);
    expect(day1).not.toHaveProperty("nodepool_ratio");
    expect(day1).not.toHaveProperty("immutable_paths");
    expect(day1.values).toEqual({ nodepools: [{ name_suffix: "workers", configs: (AGENT_DELL.spec.day1.values!.nodepools as { configs: unknown }[])[0].configs }] });
  });

  test("an edit that keeps the saved version is refused here, at the version, and nothing is sent", async ({ page }) => {
    const writes: Write[] = [];
    await open(page, "/specs/agent-dell/edit", async (p) => {
      await p.route(/\/api\/day1\/specs\/agent-dell(\?.*)?$/, (r) => {
        if (r.request().method() !== "PUT") return json(r, AGENT_DELL);
        writes.push({ body: r.request().postDataJSON(), url: new URL(r.request().url()) });
        return json(r, mockMR({ repo: "specs", iid: 24 }));
      });
    });
    const version = field(page, "metadata.version");
    const sameVersion = "1.0.0 is the current version; an edit needs a new one, which reaches each cluster through its own merge request";

    await page.getByLabel("Merkaz", { exact: true }).fill("4321");
    await page.getByRole("button", { name: /review & update/i }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(version).toContainText(sameVersion);
    await expect(alertWith(page, "before saving")).toContainText(`Version: ${sameVersion}`);
    expect(writes).toHaveLength(0);

    // A new version clears it, and the edit is saved with it
    await page.getByTestId("spec-version-input").fill("1.1.0");
    await expect(version).not.toContainText("is the current version");
    await reviewAndConfirm(page, /review & update/i);
    await expect(page.getByText("Update MR !24 opened")).toBeVisible();
    expect(writes).toHaveLength(1);
    expect(writes[0].body.metadata.version).toBe("1.1.0");
  });

  test("day1's refusal of a version used before is shown at the version field", async ({ page }) => {
    const used = "metadata.version: 0.9.0 was used before; a version never changes once saved";
    await open(page, "/specs/agent-dell/edit", async (p) => {
      await p.route(/\/api\/day1\/specs\/agent-dell(\?.*)?$/, (r) =>
        r.request().method() !== "PUT"
          ? json(r, AGENT_DELL)
          : json(r, problem(422, "VALIDATION_ERROR", "spec 'agent-dell' cannot be saved", { problems: [used] }), 422)
      );
    });

    await page.getByTestId("spec-version-input").fill("0.9.0");
    await reviewAndConfirm(page, /review & update/i);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(field(page, "metadata.version")).toContainText("0.9.0 was used before; a version never changes once saved");
  });

  test("the review previews the cluster file day1 renders, live, with saved locks shown as saved", async ({ page }) => {
    const previews: CreateClusterRequest[] = [];
    await open(page, "/specs/agent-dell/edit", async (p) => {
      await p.route(/\/api\/day1\/specs\/agent-dell(\?.*)?$/, (r) => json(r, AGENT_DELL));
      await p.route("**/api/day1/clusters/preview", (r) => {
        const body = r.request().postDataJSON() as CreateClusterRequest;
        previews.push(body);
        const pool = (body.variables.nodepools as { infra_env?: string }[])[0];
        return json(r, {
          path: `sites/${body.site}/mces/${body.mce}/hostedClusters/${body.name}.yaml`,
          yaml: `# specName: agent-dell\nowner:\n  merkaz: "${body.variables.owner_merkaz}"\nmastertag: ${body.variables.openshift_release_version}\nnodepool:\n  - infraEnvName: ${pool.infra_env}\n`,
        });
      });
    });

    const review = page.locator("section#review");
    await review.scrollIntoViewIfNeeded();
    const yaml = review.getByTestId("cluster-preview-yaml");
    await expect(yaml).toContainText("mastertag: 4.16.27");
    const first = previews[0];
    expect(first).toMatchObject({
      name: "ocp4-prod-flavor-preview-site1",
      site: "site1",
      mce: "ocp4-prod-mce-site1-a",
      spec_name: "agent-dell",
      spec_version: "1.0.0",
    });
    // What each cluster sets is filled with the template's examples
    expect(first.variables).toMatchObject({ owner_merkaz: "1234", owner_anaf: "56", owner_mador: "7", openshift_release_version: "4.16.27" });
    expect((first.variables.nodepools as Record<string, unknown>[])[0]).toMatchObject({ infra_env: "dell-r660-site1-128c-1024gb-5tb" });
    // A flavor's replicas from before 3.75.0 are no longer the editor's: day1 merges the saved preset under
    expect((first.variables.nodepools as Record<string, unknown>[])[0]).not.toHaveProperty("replicas");
    await expect(review.getByTestId("preview-samples")).toContainText("Owner · Merkaz");

    // A preset changes the preview as it is typed
    await page.getByLabel("Merkaz", { exact: true }).fill("4321");
    await expect(yaml).toContainText('merkaz: "4321"');

    // A saved lock changed here is sent as saved (day1 would refuse another value), and listed
    await page.getByTestId("nodepool-0-configs").getByRole("button", { name: "Remove nic-ring-buffer (entry 3)" }).click();
    await expect(review.getByTestId("preview-as-saved")).toContainText("Nodepool 1 · Machine configs");
    await expect.poll(() => (previews.at(-1)!.variables.nodepools as { configs: unknown[] }[])[0].configs).toEqual(
      AGENT_DELL.spec.day1.values!.nodepools instanceof Array ? (AGENT_DELL.spec.day1.values!.nodepools[0] as { configs: unknown[] }).configs : []
    );
  });
});

test.describe("Flavor editor: no replicas (ADR-0040's 2026-12-03 amendment)", () => {
  test("a nodepool has no replicas, no lock on them and no ratio, however many there are, and a save sends none", async ({ page }) => {
    const writes = await openNew(page);
    await page.getByTestId("spec-name-input").fill("agent-zones");
    for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Add nodepool" }).click();
    await nameNodepools(page);
    for (const [i, type] of ["dell", "dell", "cisco"].entries()) {
      await choose(page, page.getByTestId(`nodepool-${i}-configs`).getByRole("combobox", { name: /entry 1 hardware type$/ }), type);
    }
    await expect(page.getByLabel("Replicas", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("switch", { name: /ratio/i })).toHaveCount(0);
    await expect(page.getByTestId("legacy-replicas")).toHaveCount(0);
    await page.getByTestId("nodepool-1-toggle").click();
    await expect(page.getByTestId("nodepool-1-line")).toHaveText("pool-2 · dell · 3 machine configs");

    await reviewAndConfirm(page);
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    const day1 = writes[0].body.spec.day1;
    expect(day1).not.toHaveProperty("nodepool_ratio");
    expect(JSON.stringify(day1.values)).not.toContain("replicas");
    expect(day1.structure).toEqual({ nodepools: [{}, {}, {}] });
  });
});

test.describe("Flavor editor: the node type from the fleet's list (ADR-0072's 2026-12-03 amendment)", () => {
  const MCE = "ocp4-prod-mce-site1-a";
  const OLD = "hp-gen11-site1-64c";

  async function openWithFleet(page: Page, servers: Parameters<typeof mockServerSupply>[1] = [siteServers("r760-mtl", "site1", 7, 2), siteServers("c200-mtl", "site1", 5)]) {
    return openNew(page).then(async (writes) => {
      await mockFleetNodeTypes(page, [
        { name: "r760-mtl", mces: [MCE], confirmed: true },
        { name: OLD, mces: [MCE], confirmed: true },
      ]);
      await mockServerSupply(page, servers);
      await page.reload();
      await expect(page.getByRole("heading", { name: "New Flavor" })).toBeVisible();
      return writes;
    });
  }

  /** Pick the option whose name starts with `name`, and wait for the list's exit (a reopen mid-exit keeps its last filter). */
  async function pick(page: Page, name: string) {
    await page.getByRole("option", { name: new RegExp(`^${name}`) }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
  }

  test("lists the MCEs' and server-scan's node types with where they are, and takes a typed one of the convention", async ({ page }) => {
    const writes = await openWithFleet(page);
    await page.getByTestId("spec-name-input").fill("agent-typed");
    await choose(page, page.getByTestId("nodepool-0-configs").getByRole("combobox", { name: /entry 1 hardware type$/ }), "dell");
    const picker = page.getByTestId("nodepool-0-node-type");
    await expect(picker).toContainText("Choose a node type, e.g. c200-mtl");

    await picker.click();
    await expect(page.getByRole("option", { name: /^r760-mtl/ })).toContainText(`bare metal · site1: 9 servers, 7 to install, 2 need a fix · on ${MCE}`);
    await expect(page.getByRole("option", { name: /^c200-mtl/ })).toContainText("bare metal · site1: 5 servers, 5 to install · on no MCE yet");
    await expect(page.getByRole("option", { name: new RegExp(`^${OLD}`) })).toContainText(`one InfraEnv, off the naming convention · on ${MCE}`);
    await pick(page, "c200-mtl");
    await expect(picker).toContainText("c200-mtl");
    await expect(page.getByTestId("nodepool-0-node-type-zones")).toHaveText("At create, one NodePool per zone of the chosen MCE, and one on its InfraEnv with no zone when the MCE has it and it gets nodes.");

    // One the fleet does not have yet: typed, of the convention's grammar
    await picker.click();
    const search = page.getByRole("combobox", { name: "Search or type a node type…" });
    await search.fill("c220-kv4");
    await expect(page.getByRole("option", { name: /^c220-kv4/ })).toContainText("Not in the fleet yet: VM · 4 vCPU, a NodePool per zone of the chosen MCE");
    await pick(page, "c220-kv4");
    await expect(picker).toContainText("c220-kv4");
    await expect(page.getByTestId("nodepool-0-node-type-unlisted")).toHaveText("Not in the fleet yet: no MCE and no server in server-scan has it.");

    // Off the convention, only from the list: typed, it is listed apart with why, and choosing it changes nothing
    await picker.click();
    await search.fill("dell-r999-site1");
    await expect(page.getByRole("option", { name: /^dell-r999-site1/ })).toContainText("Cannot be preset.");
    await expect(page.getByRole("option", { name: /^dell-r999-site1/ })).toContainText("Off the naming convention <flavor>-<mtl|kv<cpu>>, like c200-mtl");
    await search.fill("c220-kv4-az1");
    await expect(page.getByRole("option", { name: /^c220-kv4-az1/ })).toContainText("An InfraEnv, node type c220-kv4 in az1: preset c220-kv4");
    await pick(page, "c220-kv4-az1");
    await expect(picker).toContainText("c220-kv4");
    await expect(picker).not.toContainText("c220-kv4-az1");
    await picker.click();
    await search.fill(OLD);
    await pick(page, OLD);
    await expect(picker).toContainText(OLD);
    await expect(page.getByTestId("nodepool-0-node-type-zones")).toContainText(`at create, one NodePool on InfraEnv ${OLD}`);
    await expect(page.getByTestId("nodepool-0-node-type-unlisted")).toHaveCount(0);

    await reviewAndConfirm(page);
    await expect(page.getByText("Flavor MR !21 opened")).toBeVisible();
    expect((writes[0].body.spec.day1.values?.nodepools as { node_type: string }[])[0].node_type).toBe(OLD);
  });

  test("says once when server-scan's servers are not counted, never 0 servers, and a node type can be cleared", async ({ page }) => {
    await openWithFleet(page, SERVER_SCAN_OFF);
    await expect(page.getByTestId("nodepool-0-server-scan-unread")).toHaveText(
      "server-scan's servers are not counted: server-scan is not configured (SERVER_SCAN_URL is empty)."
    );
    const picker = page.getByTestId("nodepool-0-node-type");
    await picker.click();
    await expect(page.getByRole("option", { name: /^r760-mtl/ })).toHaveText(/bare metal · on ocp4-prod-mce-site1-a$/);
    await expect(page.getByRole("option").filter({ hasText: "servers" })).toHaveCount(0);
    await pick(page, "r760-mtl");
    await page.getByTestId("nodepool-0-node-type-clear").click();
    await expect(picker).toContainText("Choose a node type, e.g. c200-mtl");
  });

  test("a saved node type the fleet does not list is kept as saved, and says so", async ({ page }) => {
    const saved: SpecDetail = {
      ...AGENT_DELL,
      spec: {
        ...AGENT_DELL.spec,
        day1: { ...AGENT_DELL.spec.day1, values: { nodepools: [{ ...(AGENT_DELL.spec.day1.values!.nodepools as object[])[0], node_type: "dell-r660-site1-128c" }] } },
      },
    };
    await open(page, "/specs/agent-dell/edit", async (p) => {
      await p.route(/\/api\/day1\/specs\/agent-dell(\?.*)?$/, (r) => json(r, saved));
      await mockFleetNodeTypes(p, [{ name: "r760-mtl", mces: [MCE], confirmed: true }]);
    });
    await expect(page.getByTestId("nodepool-0-node-type")).toContainText("dell-r660-site1-128c");
    await expect(page.getByTestId("nodepool-0-node-type-unlisted")).toHaveText(
      "Not in the fleet's list: kept as saved. Pick a node type of the convention to replace it."
    );
    await expect(page.getByTestId("nodepool-0-node-type-zones")).toContainText("at create, one NodePool on InfraEnv dell-r660-site1-128c");
  });
});

// ── Add-ons layout ───────────────────────────────────────────────────────────

test.describe("Flavor editor: the add-ons catalog beside a long selection", () => {
  test("side by side, the catalog stays in view and uses the screen's height; stacked, it keeps its own 500px box", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openNew(page);
    const available = page.getByTestId("addons-available");
    const list = available.locator("div.overflow-y-auto").first();
    await expect(available).toHaveCSS("position", "sticky");
    // 100dvh - 13rem: taller than the old fixed 500px on a 900px screen
    expect(parseFloat(await list.evaluate((el) => getComputedStyle(el).maxHeight))).toBeGreaterThan(500);

    await page.setViewportSize({ width: 800, height: 900 });
    await expect(available).toHaveCSS("position", "static");
    await expect(list).toHaveCSS("max-height", "500px");
  });
});
