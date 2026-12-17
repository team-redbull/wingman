/**
 * Node types and zones without live status (ADR-0072's 2026-12-02 amendment, mocked):
 * - the create form: day1 answers from its repo, so the Node type picker
 *   lists the node types the MCE's cluster files name and takes a typed one;
 *   a node type of the convention is a NodePool in every zone of the site
 *   (az1 to az3), each on `<node type>-<zone>` and marked not checked on the
 *   MCE, and the review warns about those InfraEnvs; a name off the convention
 *   is one NodePool; with the hub, the picker is the MCE's list as before;
 *   an unzoned InfraEnv (`c300-mtl`, workflows 037e7a8) is one more row of its
 *   node type, above the zones, a NodePool only with nodes, from the repo or the hub;
 * - the flavor editor: the node type is picked from the fleet's node types
 *   (the day1 repo's here, and server-scan's), takes one of the convention not
 *   in use, and says what a create does with it (ADR-0072's 2026-12-03 amendment).
 * Invented names only.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import { go, injectAdminAuth, mockDashboardApis, mockMachineConfigs, placementAnswer } from "../fixtures/api-handlers";
import { fulfillStatusOff, INFRA_ENVS, infraEnvsBody, mockFleetNodeTypes, mockServerSupply, siteServers } from "../fixtures/node-types";
import { ClusterNewPage } from "../pages/cluster-new.page";
import type { ClusterPreview, CreateClusterRequest, Mce, SpecEntry, TemplateField } from "../../types";

const SITE = "site1";
const MCE = "ocp4-prod-mce-site1-a";
const LEGACY = "dell-r660-site1-128c-1024gb-5tb";
const KV2 = ["c200-kv2-az1", "c200-kv2-az2", "c200-kv2-az3"];
/** An unzoned InfraEnv (workflows 037e7a8): servers that can't be zoned, a row of its node type. */
const UNZONED = "c300-mtl";
const SCREENSHOTS = process.env.NODE_TYPES_SCREENSHOTS;

const SCHEMA: TemplateField[] = [
  {
    name: "nodepools",
    type: "list",
    required: true,
    fields: [
      { name: "infra_env", type: "string", required: true, example: LEGACY },
      { name: "name_suffix", type: "string", required: false, default: "" },
      { name: "replicas", type: "string", required: false, default: 2 },
    ],
  },
];

const FLAVOR: SpecEntry = {
  apiVersion: "wingman.io/v1",
  kind: "ClusterSpec",
  metadata: { name: "zoned", description: "One nodepool", version: "1.0.0", labels: {} },
  spec: {
    day1: { variables: [], structure: { nodepools: [{}] }, locked_paths: [], template: "# template", values: { nodepools: [{}] } },
    day2: { addons: [] },
  },
  load_error: null,
  load_problems: [],
  warnings: [],
};

const MCES: Mce[] = [
  {
    name: MCE, site: SITE, env: "prod", letter: "a", follows_convention: true, naming_problems: [],
    default_mastertag: "4.16.27-x86_64", hub_version: "4.16.27-x86_64", cluster_count: 2, stray_files: [], problems: [],
  },
];
const PREVIEW: ClusterPreview = { yaml: "mastertag: 4.16.27-x86_64\n", path: `sites/${SITE}/mces/${MCE}/hostedClusters/ocp4-prod-zoned-site1-a.yaml` };

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** The create form on `zoned`, placed; the MCE's reads `off` (day1's repo, its files naming `named`) or from the hub. */
async function openCreate(page: Page, mode: { off: true; named: string[] } | { off: false; hub: string[] }) {
  const previews: CreateClusterRequest[] = [];
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/specs/template/schema**", (r) => json(r, SCHEMA));
  await page.route(INFRA_ENVS, (r) => (mode.off ? fulfillStatusOff(r, mode.named) : json(r, infraEnvsBody(r, mode.hub))));
  await page.route("**/api/day1/machine-configs", (r) => json(r, mockMachineConfigs));
  await page.route(/\/api\/day1\/mces(\?.*)?$/, (r) => json(r, MCES));
  await page.route("**/api/day2/addons", (r) => json(r, []));
  await page.route("**/api/day1/specs", (r) => json(r, [FLAVOR]));
  await page.route("**/api/day1/sites", (r) => json(r, [SITE]));
  await page.route("**/api/day1/placement**", (r) => json(r, placementAnswer(new URL(r.request().url()).searchParams)));
  await page.route("**/api/day1/clusters/name-suggestion**", (r) =>
    json(r, { name: "ocp4-prod-zoned-site1-a", env: "prod", short_name: "zoned", sequence: "a", problems: [] })
  );
  await page.route("**/api/day1/clusters/preview", (r) => {
    previews.push(r.request().postDataJSON());
    return json(r, PREVIEW);
  });
  const form = new ClusterNewPage(page);
  await form.goto();
  await form.chooseSpec("zoned");
  await form.place({ site: SITE, env: "prod", version: "4.16.27" });
  return { form, previews };
}

const zone = (page: Page, infraEnv: string) => page.getByTestId(`nodepool-0-zone-${infraEnv}`);
const sent = (previews: CreateClusterRequest[]) => (previews.at(-1)?.variables.nodepools as Record<string, unknown>[])[0];

test.describe("The create form without live status", () => {
  test("a node type the MCE's clusters use is a NodePool in every zone, each not checked, and the review warns", async ({ page }) => {
    const { form, previews } = await openCreate(page, { off: true, named: ["c200-kv2-az1", LEGACY] });
    await expect(page.getByTestId("node-types-source")).toContainText("Node types not checked on the MCE (live status is off)");
    await expect(page.getByTestId("node-types-source")).toContainText("every zone of site1 (az1, az2, az3)");
    await form.nodeType(0).click();
    await expect(form.option(/^c200-kv2/)).toContainText("VM · 2 vCPU · az1 · az2 · az3");
    await expect(form.option(new RegExp(`^${LEGACY}`))).toBeVisible();
    await form.option(/^c200-kv2/).click();

    await expect(page.getByTestId("nodepool-0-zones-note")).toHaveCount(0);
    await page.getByTestId("nodepool-0-nodepools-toggle").click();
    for (const infraEnv of KV2) {
      await expect(zone(page, infraEnv)).toBeVisible();
      await expect(page.getByTestId(`nodepool-0-zone-${infraEnv}-available`)).toHaveText("— available servers");
      await expect(page.getByTestId(`nodepool-0-zone-${infraEnv}-unchecked`)).toHaveText("Not checked on the MCE: live status is off.");
    }
    await zone(page, KV2[2]).getByRole("spinbutton").fill("0");
    if (SCREENSHOTS) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.getByTestId("nodepool-0-zones").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SCREENSHOTS}/create-zone-rows-without-live-status.png` });
    }

    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({ name_suffix: "", node_type: "c200-kv2", zones: KV2.map((z, i) => ({ infra_env: z, replicas: i === 2 ? 0 : 2 })) });
    const warning = form.reviewDialog.getByTestId("unchecked-infra-envs");
    await expect(warning).toContainText(`3 InfraEnvs not checked on ${MCE}: live status is off`);
    for (const infraEnv of KV2) await expect(warning.getByText(infraEnv, { exact: true })).toBeVisible();
    await expect(warning).toContainText("waits for Agents forever");
    if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/create-review-warning.png` });
  });

  test("a typed node type of the convention spreads like a listed one; a name off it stays one NodePool", async ({ page }) => {
    const { form, previews } = await openCreate(page, { off: true, named: [] });
    await form.pickNodeType(0, "c220-mtl");
    await page.getByTestId("nodepool-0-nodepools-toggle").click();
    for (const z of ["az1", "az2", "az3"]) await expect(page.getByTestId(`nodepool-0-zone-c220-mtl-${z}-unchecked`)).toContainText("Not checked on the MCE");
    await page.getByLabel("Nodepool 1 name suffix").fill("gpu");
    await expect(page.getByTestId("nodepool-0-nodepool-c220-mtl-az2")).toContainText("c220-mtl-az2-gpu on InfraEnv c220-mtl-az2");

    await form.pickNodeType(0, LEGACY);
    await expect(page.getByTestId("nodepool-0-zones")).toHaveCount(0);
    await expect(page.getByTestId("nodepool-0-zones-note")).toHaveText(`One NodePool, on InfraEnv ${LEGACY}. Not checked on the MCE: live status is off.`);
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toMatchObject({ infra_env: LEGACY, replicas: 2 });
    expect(sent(previews)).not.toHaveProperty("zones");
    await expect(form.reviewDialog.getByTestId("unchecked-infra-envs")).toContainText(LEGACY);
  });

  test("an unzoned InfraEnv the MCE's clusters use is a row above its node type's zones, a NodePool only with nodes", async ({ page }) => {
    const { form, previews } = await openCreate(page, { off: true, named: [UNZONED] });
    await expect(page.getByTestId("node-types-source")).toContainText("and a row for its InfraEnv with no zone when its clusters use one");
    await form.nodeType(0).click();
    await expect(form.option(/^c300-mtl/)).toContainText("bare metal · no zone · az1 · az2 · az3");
    await form.option(/^c300-mtl/).click();
    await expect(zone(page, UNZONED).getByRole("rowheader")).toHaveText("no zone");
    for (const z of ["az1", "az2", "az3"]) await expect(zone(page, `${UNZONED}-${z}`)).toBeVisible();
    await page.getByTestId("nodepool-0-nodepools-toggle").click();
    await expect(page.getByTestId(`nodepool-0-nodepool-${UNZONED}`)).toContainText(`${UNZONED} on InfraEnv ${UNZONED}`);
    await zone(page, UNZONED).getByRole("spinbutton").fill("0");
    // A row at 0 writes no NodePool, the unzoned one as any other (ADR-0075)
    await expect(page.getByTestId(`nodepool-0-nodepool-${UNZONED}-none`)).toHaveText(" · at 0: not written");
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({ name_suffix: "", node_type: UNZONED, zones: ["az1", "az2", "az3"].map((z) => ({ infra_env: `${UNZONED}-${z}`, replicas: 2 })) });
  });
});

test.describe("The create form with live status", () => {
  test("lists the MCE's node types only, as before: nothing typed, nothing unchecked, no warning", async ({ page }) => {
    const { form } = await openCreate(page, { off: false, hub: ["r760-mtl-az1", "r760-mtl-az2", "r760-mtl-az3"] });
    await expect(page.getByTestId("node-types-source")).toHaveCount(0);
    await form.nodeType(0).click();
    await page.getByRole("combobox", { name: "Search node types…" }).fill("c220-mtl");
    await expect(page.getByText("No node type matches.", { exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Search node types…" }).fill("r760");
    await form.option(/^r760-mtl/).click();
    await expect(zone(page, "r760-mtl-az1")).toBeVisible();
    await expect(page.getByText("not checked on the MCE")).toHaveCount(0);
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    await expect(form.reviewDialog.getByTestId("unchecked-infra-envs")).toHaveCount(0);
  });

  test("lists an unzoned InfraEnv as its node type's row with no zone, above the zones", async ({ page }) => {
    const { form, previews } = await openCreate(page, { off: false, hub: [`${UNZONED}-az1`, UNZONED, `${UNZONED}-az2`] });
    await form.nodeType(0).click();
    await expect(form.option(/^c300-mtl/)).toHaveCount(1);
    await expect(form.option(/^c300-mtl/)).toContainText("bare metal · no zone · az1 · az2");
    await form.option(/^c300-mtl/).click();
    const rows = page.getByTestId("nodepool-0-zones").getByRole("rowheader");
    await expect(rows).toHaveText(["no zone", "az1", "az2"]);
    await zone(page, `${UNZONED}-az2`).getByRole("spinbutton").fill("0");
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({
      name_suffix: "",
      node_type: UNZONED,
      zones: [UNZONED, `${UNZONED}-az1`, `${UNZONED}-az2`].map((infra_env, i) => ({ infra_env, replicas: i === 2 ? 0 : 2 })),
    });
  });
});

test.describe("The flavor editor's node type", () => {
  test("picks from the fleet's node types, takes one of the convention not in use, and says what a create does", async ({ page }) => {
    await injectAdminAuth(page);
    await mockDashboardApis(page);
    await mockFleetNodeTypes(page, [
      { name: "c200-mtl", mces: [MCE, "ocp4-prod-mce-site2-a"], confirmed: false },
      { name: LEGACY, mces: [MCE], confirmed: false },
    ]);
    await mockServerSupply(page, [siteServers("c200-mtl", SITE, 3, 1)]);
    await page.route("**/api/day2/addons", (r) => json(r, []));
    await page.route("**/api/day1/specs/template", (r) => json(r, "# cluster-template.j2"));
    await page.route("**/api/day1/specs/template/schema**", (r) => json(r, []));
    await page.route("**/api/day1/machine-configs", (r) => json(r, mockMachineConfigs));
    await go(page, "/specs/new");

    const picker = page.getByTestId("nodepool-0-node-type");
    await expect(picker).toContainText("Choose a node type, e.g. c200-mtl");
    await picker.click();
    await expect(page.getByRole("option", { name: /^c200-mtl/ })).toContainText(
      `bare metal · ${SITE}: 4 servers, 3 to install, 1 needs a fix · on 2 MCEs · from the day1 repo`
    );
    await expect(page.getByRole("option", { name: new RegExp(`^${LEGACY}`) })).toContainText("one InfraEnv, off the naming convention");
    await page.getByRole("option", { name: /^c200-mtl/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(picker).toContainText("c200-mtl");
    await expect(page.getByTestId("nodepool-0-node-type-zones")).toHaveText("At create, one NodePool per zone of the chosen MCE, and one on its InfraEnv with no zone when the MCE has it and it gets nodes.");

    const search = page.getByRole("combobox", { name: "Search or type a node type…" });
    await picker.click();
    await search.fill("c220-kv4");
    await page.getByRole("option", { name: /^c220-kv4/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(picker).toContainText("c220-kv4");
    await expect(page.getByTestId("nodepool-0-node-type-zones")).toHaveText("At create, one NodePool per zone of the chosen MCE, and one on its InfraEnv with no zone when the MCE has it and it gets nodes.");

    await picker.click();
    await search.fill(LEGACY);
    await page.getByRole("option", { name: new RegExp(`^${LEGACY}`) }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
    await expect(page.getByTestId("nodepool-0-node-type-zones")).toContainText(`at create, one NodePool on InfraEnv ${LEGACY}`);

    // An InfraEnv's name is not a node type: typed, it says which to preset and changes nothing
    await picker.click();
    await search.fill("c220-kv4-az1");
    await expect(page.getByRole("option", { name: /^c220-kv4-az1/ })).toContainText("Cannot be preset. An InfraEnv, node type c220-kv4 in az1: preset c220-kv4");
    await page.keyboard.press("Escape");
    await expect(picker).toContainText(LEGACY);

    await page.getByTestId("nodepool-0-toggle").click();
    await expect(page.getByTestId("nodepool-0-line")).toContainText(LEGACY);
  });
});
