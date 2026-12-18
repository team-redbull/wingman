/**
 * Logical nodepools (ADR-0072, mocked): the customer picks a node type and
 * sets each zone's replicas; the request carries `node_type` and `zones`, and
 * day1 writes a NodePool per zone with one configuration.
 * - the create form: the Node type picker, a row per zone with its stepper
 *   (0 allowed, one node at least in all), its available servers and its dot, the footer's
 *   server-scan count, the NodePools' names behind the disclosure, the request
 *   and placement's needs; a flavor's preset node type and its old replicas
 *   only as each zone's start; a flavor's older InfraEnv spread over every
 *   zone; a preset node type spread over the site's zones without live status;
 * - the cluster page: the Node pools tab and Edit cluster group the NodePools
 *   of one node type and suffix; the drift tab says which NodePools' Nodes
 *   carry no zone label, and Edit cluster writes a new NodePool's;
 * - the flavor editor: a nodepool presets its node type;
 * - ADR-0075: a flavor's named nodepool spans several node types (Add node
 *   type), a row at 0 writes no NodePool and a nodepool may be at 0 while the
 *   cluster has a node; Edit cluster sets a logical nodepool's rows, adds a
 *   node type and deletes an empty NodePool; the cluster page groups by name;
 * - ADR-0075's 2026-12-18 amendment: Edit cluster's Nodepools and YAML views
 *   edit one text, each zone's NodePool is in its tooltip, Add node type takes
 *   a typed node type off the hub, and a card shows the flavor's locks;
 *   then an existing NodePool's replicas are read-only, Scale's (ADR-0062
 *   decision 5), with a link to the Nodes tab; only an added one is stepped.
 * Invented names only.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import { go, injectAdminAuth, mockClusterNodes, mockDashboardApis, mockMachineConfigs, mockNodePool, mockNodes, placementAnswer } from "../fixtures/api-handlers";
import { fileText, fillFile, showView } from "../fixtures/edit-cluster";
import { fulfillStatusOff, INFRA_ENVS, infraEnvsBody, mockServerSupply, siteServers } from "../fixtures/node-types";
import { ClusterNewPage } from "../pages/cluster-new.page";
import type { ClusterDetail, ClusterPreview, CreateClusterRequest, Mce, NodeTypeServers, SpecEntry, TemplateField } from "../../types";

const AZ = ["r760-mtl-az1", "r760-mtl-az2", "r760-mtl-az3"];
const C200 = ["c200-mtl-az1", "c200-mtl-az2", "c200-mtl-az3"];
const C203 = ["c203-mtl-az1", "c203-mtl-az2", "c203-mtl-az3"];
const SITE = "site1";
const MCE = "ocp4-prod-mce-site1-a";
const STATIC = [{ name: "workers-chrony-configuration" }];

const SCHEMA: TemplateField[] = [
  { name: "owner_merkaz", type: "string", required: true, example: "1234" },
  { name: "owner_anaf", type: "string", required: true, example: "56" },
  { name: "owner_mador", type: "string", required: true, example: "7" },
  {
    name: "nodepools",
    type: "list",
    required: true,
    fields: [
      { name: "infra_env", type: "string", required: true, example: AZ[0] },
      { name: "name_suffix", type: "string", required: false, default: "" },
      { name: "replicas", type: "string", required: false, default: 2 },
      { name: "configs", type: "list", required: false, default: [], fields: [{ name: "name", type: "string", required: true }] },
    ],
  },
];

const flavor = (pool: Record<string, unknown>, locked: string[] = []): SpecEntry => ({
  apiVersion: "wingman.io/v1",
  kind: "ClusterSpec",
  metadata: { name: "zoned", description: "One logical nodepool", version: "1.0.0", labels: {} },
  spec: {
    day1: { variables: [], structure: { nodepools: [{}] }, locked_paths: locked, template: "# template", values: { nodepools: [{ configs: STATIC, ...pool }] } },
    day2: { addons: [] },
  },
  load_error: null,
  load_problems: [],
  warnings: [],
});

const MCES: Mce[] = [
  {
    name: MCE, site: SITE, env: "prod", letter: "a", follows_convention: true, naming_problems: [],
    default_mastertag: "4.16.27-x86_64", hub_version: "4.16.27-x86_64", cluster_count: 4, stray_files: [], problems: [],
  },
];
const PREVIEW: ClusterPreview = { yaml: "mastertag: 4.16.27-x86_64\n", path: `sites/${SITE}/mces/${MCE}/hostedClusters/ocp4-prod-zoned-site1-a.yaml` };

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: status >= 400 ? "application/problem+json" : "application/json", body: JSON.stringify(body) });

/** What the create form reads beside the flavor: each InfraEnv's free Agents, server-scan's servers by node type. */
interface Fleet {
  spares?: Record<string, number>;
  servers?: NodeTypeServers[];
}

async function base(page: Page, typesOff = false, fleet: Fleet = {}) {
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  if (fleet.servers) await mockServerSupply(page, fleet.servers);
  await page.route("**/api/day1/specs/template/schema**", (r) => json(r, SCHEMA));
  await page.route(INFRA_ENVS, (r) => (typesOff ? fulfillStatusOff(r) : json(r, infraEnvsBody(r, [...AZ, "g12-mtl-az1", ...C200, ...C203], fleet.spares))));
  await page.route("**/api/day1/machine-configs", (r) => json(r, mockMachineConfigs));
  await page.route(/\/api\/day1\/mces(\?.*)?$/, (r) => json(r, MCES));
  await page.route("**/api/day2/addons", (r) => json(r, []));
}

async function openCreate(page: Page, spec: SpecEntry, typesOff = false, fleet: Fleet = {}) {
  const previews: CreateClusterRequest[] = [];
  const needs: string[][] = [];
  await base(page, typesOff, fleet);
  await page.route("**/api/day1/specs", (r) => json(r, [spec]));
  await page.route("**/api/day1/sites", (r) => json(r, [SITE]));
  await page.route("**/api/day1/placement**", (r) => {
    const query = new URL(r.request().url()).searchParams;
    needs.push(query.getAll("need"));
    return json(r, placementAnswer(query));
  });
  await page.route("**/api/day1/clusters/name-suggestion**", (r) =>
    json(r, { name: "ocp4-prod-zoned-site1-a", env: "prod", short_name: "zoned", sequence: "a", problems: [] })
  );
  await page.route("**/api/day1/clusters/preview", (r) => {
    previews.push(r.request().postDataJSON());
    return json(r, PREVIEW);
  });
  const form = new ClusterNewPage(page);
  await form.goto();
  await form.chooseSpec(spec.metadata.name);
  await form.place({ site: SITE, env: "prod", version: "4.16.27" });
  for (const owner of ["1234", "56", "7"]) await form.templateInput(owner).fill(owner);
  return { form, previews, needs };
}

const zone = (page: Page, infraEnv: string) => page.getByTestId(`nodepool-0-zone-${infraEnv}`);
const sent = (previews: CreateClusterRequest[]) => (previews.at(-1)?.variables.nodepools as Record<string, unknown>[])[0];

test.describe("A logical nodepool on the create form", () => {
  test("is a node type and a NodePool per zone, each zone's nodes set by its stepper, a zone at 0 included", async ({ page }) => {
    const { form, previews, needs } = await openCreate(page, flavor({}));
    await page.getByTestId("infra-env-select-nodepools[0].infra_env").click();
    await expect(form.option("r760-mtl")).toContainText("bare metal · az1 · az2 · az3");
    await expect(form.option("g12-mtl")).toContainText("bare metal · az1");
    await form.option("r760-mtl").click();
    await expect(page.getByTestId("nodepool-0-zones-note")).toHaveCount(0);
    for (const infraEnv of AZ) await expect(zone(page, infraEnv).getByRole("spinbutton")).toHaveValue("2");
    const fewer = page.getByRole("button", { name: "One replica fewer for nodepool 1 in az2" });
    await fewer.click();
    await fewer.click();
    await expect(fewer).toBeDisabled();
    await expect(zone(page, AZ[1]).getByRole("spinbutton")).toHaveValue("0");
    await expect(page.getByTestId("nodepool-0-name-prefix")).toHaveText("r760-mtl-<zone>-");
    await page.getByLabel("Nodepool 1 name suffix").fill("gpu");
    await expect(page.getByTestId("nodepool-0-name-preview")).toContainText(`NodePools ${AZ.map((z) => `${z}-gpu`).join(", ")}`);
    await expect(page.getByTestId("nodepool-0-zones-total")).toContainText("4 nodes in 3 zones");
    await expect.poll(() => needs.at(-1)).toEqual([`${AZ[0]}:2`, `${AZ[2]}:2`]);

    // The NodePools themselves are behind the disclosure
    await expect(page.getByTestId("nodepool-0-nodepools")).toBeHidden();
    await page.getByTestId("nodepool-0-nodepools-toggle").click();
    await expect(page.getByTestId(`nodepool-0-nodepool-${AZ[2]}`)).toContainText(`${AZ[2]}-gpu on InfraEnv ${AZ[2]}; its Nodes labelled zone az3`);

    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({
      name_suffix: "gpu",
      configs: STATIC,
      node_type: "r760-mtl",
      zones: [
        { infra_env: AZ[0], replicas: 2 },
        { infra_env: AZ[1], replicas: 0 },
        { infra_env: AZ[2], replicas: 2 },
      ],
    });
  });

  test("every zone at 0 stops the review: the cluster needs a node (ADR-0075)", async ({ page }) => {
    const { form, previews } = await openCreate(page, flavor({ node_type: "r760-mtl", replicas: 0 }));
    await expect(page.getByTestId("nodepools-zero")).toHaveText("Every nodepool is at 0 nodes: the cluster needs one node at least");
    await expect(page.getByTestId("nodepool-0-zones-problem")).toHaveCount(0);
    await page.getByRole("spinbutton", { name: "Replicas of nodepool 1 in az3" }).focus();
    await page.keyboard.press("ArrowUp");
    await expect(zone(page, AZ[2]).getByRole("spinbutton")).toHaveValue("1");
    await expect(page.getByTestId("nodepools-zero")).toHaveCount(0);
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toMatchObject({ zones: [{ replicas: 0 }, { replicas: 0 }, { replicas: 1 }] });
  });

  test("each zone's available servers, its InfraEnv's free Agents, and its dot: green when they cover its nodes, red when not", async ({ page }) => {
    const servers = [siteServers("r760-mtl", SITE, 5, 2, 12, "az1")];
    await openCreate(page, flavor({ node_type: "r760-mtl", replicas: 1 }), false, { servers, spares: { [AZ[0]]: 3, [AZ[1]]: 0, [AZ[2]]: 1 } });
    await expect(page.getByTestId("nodepool-0-supply")).toHaveText(
      "server-scan: 5 r760-mtl servers at site1 (5 in az1), for herzi to install; 2 more need a fix"
    );
    const fill = (infraEnv: string) => page.getByTestId(`nodepool-0-zone-${infraEnv}-fill`);
    await expect(page.getByTestId(`nodepool-0-zone-${AZ[0]}-available`)).toHaveText("3 available servers");
    await expect(fill(AZ[0])).toHaveAttribute("data-fill", "covered");
    await expect(fill(AZ[1])).toHaveAttribute("data-fill", "short");
    await expect(fill(AZ[2])).toHaveAttribute("data-fill", "covered");
    await expect(fill(AZ[1])).toHaveAccessibleName("az2: short of available servers. az2 needs 1: 0 available servers in r760-mtl-az2, 1 missing.");

    await page.getByRole("button", { name: "One replica more for nodepool 1 in az3" }).click();
    await expect(page.getByTestId("nodepool-0-zones-total")).toContainText("4 nodes in 3 zones");
    await expect(fill(AZ[2])).toHaveAttribute("data-fill", "short");
    await fill(AZ[0]).hover();
    await expect(page.locator('[data-slot="tooltip-content"]')).toContainText("az1 needs 1: 3 available servers in r760-mtl-az1, enough.");
  });

  test("a node type in one zone is one NodePool, sent as that InfraEnv", async ({ page }) => {
    const { form, previews } = await openCreate(page, flavor({}));
    await page.getByTestId("infra-env-select-nodepools[0].infra_env").click();
    await form.option("g12-mtl").click();
    await expect(page.getByTestId("nodepool-0-zones-note")).toHaveText(
      "In one zone on this MCE (az1): one NodePool, its Nodes labelled topology.kubernetes.io/zone=az1."
    );
    await expect(page.getByTestId("nodepool-0-zones")).toHaveCount(0);
    await expect(page.getByTestId("nodepool-0-name-prefix")).toHaveText("g12-mtl-az1-");
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toMatchObject({ infra_env: "g12-mtl-az1", replicas: 2 });
    expect(sent(previews)).not.toHaveProperty("zones");
  });

  test("a flavor's node type is preset, and its old locked replicas only start every zone", async ({ page }) => {
    const { form, previews } = await openCreate(page, flavor({ node_type: "r760-mtl", replicas: 3 }, ["nodepools[0].replicas"]));
    for (const infraEnv of AZ) {
      await expect(zone(page, infraEnv).getByRole("spinbutton")).toHaveValue("3");
      await expect(zone(page, infraEnv).getByRole("spinbutton")).toBeEditable();
    }
    await page.getByRole("button", { name: "One replica fewer for nodepool 1 in az3" }).click();
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({ name_suffix: "", configs: STATIC, node_type: "r760-mtl", zones: [3, 3, 2].map((replicas, i) => ({ infra_env: AZ[i], replicas })) });
  });

  test("a zone label in the node labels stops the review: each zone's NodePool gets its own", async ({ page }) => {
    const { form, previews } = await openCreate(page, flavor({ node_type: "r760-mtl", node_labels: { "topology.kubernetes.io/zone": "az1" } }));
    await expect(page.getByTestId("nodepool-0-zones-problem")).toHaveText(
      "Leave topology.kubernetes.io/zone out of its node labels: Wingman sets each zone's own (az1, az2, az3)"
    );
    await form.review();
    await expect(page.getByText("Nodepool 1 › Node type: Leave topology.kubernetes.io/zone out of its node labels", { exact: false })).toBeVisible();
    expect(previews).toHaveLength(0);
  });

  test("a flavor's older InfraEnv is one zone until it is spread over every zone", async ({ page }) => {
    await openCreate(page, flavor({ infra_env: AZ[1] }));
    await expect(page.getByTestId("nodepool-0-one-zone")).toContainText("Only r760-mtl · az2: the flavor names this one InfraEnv");
    await expect(page.getByTestId("nodepool-0-zones")).toHaveCount(0);
    await page.getByTestId("nodepool-0-spread").click();
    await expect(page.getByTestId("nodepool-0-zones")).toBeVisible();
    await expect(zone(page, AZ[0])).toBeVisible();
  });

  test("without live status a flavor's node type is a NodePool in every zone of the site, none checked, its Agents unknown", async ({ page }) => {
    const { form, previews } = await openCreate(page, flavor({ node_type: "r760-mtl" }), true);
    await expect(page.getByTestId("node-types-source")).toContainText("live status is off");
    await expect(form.nodeType(0)).toContainText("r760-mtl");
    for (const infraEnv of AZ) await expect(page.getByTestId(`nodepool-0-zone-${infraEnv}-available`)).toHaveText("— available servers");
    await expect(page.getByTestId("nodepool-0-supply")).toHaveText("server-scan: server-scan is not configured (SERVER_SCAN_URL is empty).");
    await page.getByTestId("nodepool-0-nodepools-toggle").click();
    for (const infraEnv of AZ) {
      await expect(page.getByTestId(`nodepool-0-zone-${infraEnv}-unchecked`)).toHaveText("Not checked on the MCE: live status is off.");
    }
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({ name_suffix: "", configs: STATIC, node_type: "r760-mtl", zones: AZ.map((z) => ({ infra_env: z, replicas: 2 })) });
    await expect(form.reviewDialog.getByTestId("unchecked-infra-envs")).toContainText("3 InfraEnvs not checked");
  });
});

const named = (pools: Record<string, unknown>[]): SpecEntry => {
  const spec = flavor({});
  spec.metadata.name = "solr";
  spec.spec.day1.structure = { nodepools: pools.map(() => ({})) };
  spec.spec.day1.values = { nodepools: pools.map((pool) => ({ configs: STATIC, ...pool })) };
  return spec;
};

test.describe("A flavor's logical nodepool over several node types (ADR-0075)", () => {
  test("keeps the flavor's name, spans a second node type whose zones start at 0, and sends every row", async ({ page }) => {
    const { form, previews, needs } = await openCreate(page, named([{ name_suffix: "primary", node_type: "c200-mtl" }]));
    await expect(page.getByTestId("nodepool-0-name-pool")).toHaveText("primary");
    await expect(page.getByLabel("Nodepool 1 name suffix")).toHaveCount(0);
    await expect(page.getByTestId("add-nodepools")).toHaveCount(0); // a new nodepool is a flavor change
    for (const infraEnv of C200) await expect(zone(page, infraEnv).getByRole("spinbutton")).toHaveValue("2");

    await page.getByTestId("nodepool-0-add-node-type-select").click();
    await form.option("c203-mtl").click();
    const section = page.getByTestId("nodepool-0-type-c203-mtl-node-type-rows");
    await expect(section).toHaveAttribute("aria-label", "Node type c203-mtl");
    for (const infraEnv of C203) await expect(zone(page, infraEnv).getByRole("spinbutton")).toHaveValue("0");
    await page.getByRole("button", { name: "One replica more for nodepool 1 c203-mtl in az1" }).click();
    const fewer = page.getByRole("button", { name: "One replica fewer for nodepool 1 c200-mtl in az3" });
    await fewer.click();
    await fewer.click();
    await expect(page.getByTestId("nodepool-0-name-preview")).toContainText(
      `NodePools ${[...C200, ...C203].map((z) => `${z}-primary`).join(", ")}`
    );
    await expect.poll(() => needs.at(-1)).toEqual([`${C200[0]}:2`, `${C200[1]}:2`, `${C203[0]}:1`]);

    // A row at 0 writes no NodePool
    await page.getByTestId("nodepool-0-nodepools-toggle").click();
    await expect(page.getByTestId(`nodepool-0-nodepool-${C200[2]}-none`)).toHaveText(" · at 0: not written");
    await expect(page.getByTestId("nodepool-0-nodepools")).toContainText("A zone at 0 writes no NodePool: raising it later in Edit cluster adds one.");

    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({
      name_suffix: "primary",
      configs: STATIC,
      node_type: "c200-mtl",
      zones: [
        { infra_env: C200[0], replicas: 2 },
        { infra_env: C200[1], replicas: 2 },
        { infra_env: C200[2], replicas: 0 },
        { infra_env: C203[0], replicas: 1 },
        { infra_env: C203[1], replicas: 0 },
        { infra_env: C203[2], replicas: 0 },
      ],
    });
  });

  test("lets one nodepool be at 0 everywhere while another has nodes, and takes a second node type back", async ({ page }) => {
    const spec = named([{ name_suffix: "primary", node_type: "c200-mtl" }, { name_suffix: "replicas", node_type: "r760-mtl" }]);
    const { form, previews } = await openCreate(page, spec);
    await expect(page.getByTestId("nodepool-1-name-pool")).toHaveText("replicas");
    for (const infraEnv of AZ) {
      const fewer = page.getByRole("button", { name: `One replica fewer for nodepool 2 in ${infraEnv.slice(-3)}` });
      await fewer.click();
      await fewer.click();
    }
    await expect(page.getByTestId("nodepools-zero")).toHaveCount(0);
    await page.getByTestId("nodepool-0-add-node-type-select").click();
    await form.option("c203-mtl").click();
    await page.getByTestId("nodepool-0-type-c203-mtl-remove").click();
    await expect(page.getByTestId("nodepool-0-type-c203-mtl-node-type-rows")).toHaveCount(0);
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    const pools = previews.at(-1)?.variables.nodepools as Record<string, unknown>[];
    expect(pools[0]).toMatchObject({ name_suffix: "primary", node_type: "c200-mtl", zones: C200.map((z) => ({ infra_env: z, replicas: 2 })) });
    expect(pools[1]).toMatchObject({ name_suffix: "replicas", node_type: "r760-mtl", zones: AZ.map((z) => ({ infra_env: z, replicas: 0 })) });
    expect(pools[0]).not.toHaveProperty("more_node_types");
  });

  test("an older flavor with an unnamed nodepool keeps its Name suffix and its Add nodepool", async ({ page }) => {
    await openCreate(page, named([{ node_type: "c200-mtl" }]));
    await expect(page.getByLabel("Nodepool 1 name suffix")).toBeEditable();
    await expect(page.getByTestId("add-nodepools")).toBeVisible();
  });
});

// ── The cluster page ─────────────────────────────────────────────────────────

const NAME = "ocp4-prod-zoned-site1-a";
const YAML = `owner:
  merkaz: "1"
mastertag: 4.16.27-x86_64
nodepool:
${AZ.map((z, i) => `- infraEnvName: ${z}\n  name: ${z}-gpu\n  replicas: ${[2, 0, 1][i]}\n  configs:\n  - name: workers-chrony-configuration\n`).join("")}- infraEnvName: g12-mtl-az1
  name: g12-mtl-az1
  replicas: 1
`;
const filePool = (infra: string, poolName: string, replicas: number) => ({
  name: poolName, infra_env_name: infra, additional_infra_env_names: [], replicas, allow_deletion: false,
  configs: ["workers-chrony-configuration"], node_labels: {}, tuning_config: null,
});
const DETAIL: ClusterDetail = {
  name: NAME,
  site: SITE,
  mce: MCE,
  yaml: YAML,
  gitlab_url: "https://gitlab.example.com/gitops-day1/platform-config/-/blob/main/x.yaml",
  path: `sites/${SITE}/mces/${MCE}/hostedClusters/${NAME}.yaml`,
  last_commit_id: "0c904bfafde4c4ed24416190ea224ee25cdcf738",
  metadata: { spec_name: null, spec_version: null, created_by: "alice", created_at: null, site: SITE, mce: MCE, variables: {}, immutable_paths: [], requested_addons: [] },
  values: {
    owner: { merkaz: "1", anaf: "2", mador: "3" },
    mastertag: "4.16.27-x86_64",
    platform: "agent",
    nodepools: [...AZ.map((z, i) => filePool(z, `${z}-gpu`, [2, 0, 1][i])), filePool("g12-mtl-az1", "g12-mtl-az1", 1)],
    network: { vlan_id: null, dhcp_network: null, segment: null },
    cluster_name: null,
    automation_keys: [],
  },
  hosted_cluster: { cluster_name: "prod-zoned-site1-a", name: "openshift-prod-zoned-site1-a", namespace: "hcp-prod-zoned-site1-a" },
  naming: { follows_convention: true, env: "prod", short_name: "zoned", sequence: "a", problems: [] },
  mce_default_mastertag: "4.16.27-x86_64",
  problems: [],
  segments_manager: null,
};

const NOT_LINKED = { cluster: NAME, site: SITE, mce: MCE, state: "not_linked", is_drifted: false, spec_name: null, spec_version: null, current_spec_version: null, value_drift: [], addon_drift: [], version_differences: [], error: null, update: null };

async function openCluster(page: Page, drift: Record<string, unknown> = NOT_LINKED, detail: ClusterDetail = DETAIL, routes?: () => Promise<void>, typesOff = false) {
  await base(page, typesOff);
  await routes?.();
  await page.route(/\/api\/day1\/clusters\/[^/]+\/status\?/, (r) => json(r, {}, 501));
  await page.route(`**/api/day1/clusters/${NAME}?**`, (r) => json(r, detail));
  await page.route(`**/api/day1/clusters/${NAME}/drift?**`, (r) => json(r, drift));
  await page.route(`**/api/day2/clusters/${NAME}/**`, (r) => json(r, r.request().url().includes("/history") ? [] : { cluster: NAME, mce: MCE, id: `hosted:${SITE}:prod:${MCE}:${NAME}`, kind: "hosted", site: SITE, env: "prod", ocp_version: "4.16.27", installed: [], excluded: [], warnings: [], argocd_note: "" }));
  await go(page, `/clusters/${NAME}?site=${SITE}&mce=${MCE}`);
}

test.describe("A logical nodepool on the cluster page", () => {
  test("is one group on the Node pools card, each zone's NodePool under it", async ({ page }) => {
    await openCluster(page);
    const group = page.getByTestId("nodepool-group-0");
    await expect(group).toContainText("r760-mtl · gpu");
    await expect(group).toContainText("3 zones, 3 nodes: az1 2 · az2 0 · az3 1, one configuration");
    await expect(page.getByTestId("nodepool-group-3")).toHaveCount(0);
    await expect(page.getByTestId("nodepool-row-1")).toContainText("r760-mtl · az2");
  });

  test("the drift tab says which NodePools' Nodes carry no zone label, and that a new NodePool is the way", async ({ page }) => {
    const missing = AZ.map((z, index) => ({ nodepool: { index, name: `${z}-gpu` }, zone: z.slice(-3) }));
    await openCluster(page, { ...NOT_LINKED, state: "in_sync", spec_name: "zoned", spec_version: "1.0.0", current_spec_version: "1.0.0", missing_zone_labels: missing });
    await page.getByRole("tab", { name: "Drift" }).click();
    await expect(page.getByText("The cluster holds every value", { exact: false })).toBeVisible();
    const notice = page.getByTestId("drift-missing-zone-labels");
    await expect(notice).toContainText("No zone label on these NodePools' Nodes");
    await expect(notice).toContainText(
      `${AZ.map((z) => `${z}-gpu (${z.slice(-3)})`).join(", ")} were made before Wingman labelled zones, so their Nodes carry no topology.kubernetes.io/zone.`
    );
    await expect(notice).toContainText("Not drift: a sync never changes an existing NodePool.");
    await expect(notice).toContainText("To get Nodes labelled with their zone, add a new NodePool in Edit cluster");
    await expect(page.getByText("adds it to", { exact: false })).toHaveCount(0);
  });

  test("is a card in Edit cluster's Nodepools view, and a zone whose configuration differs is said", async ({ page }) => {
    await openCluster(page);
    await page.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByTestId("edit-view-nodepools")).toHaveAttribute("aria-selected", "true");
    const panel = page.getByTestId("edit-logical-pools");
    const gpu = panel.getByTestId("edit-pool-gpu");
    await expect(gpu.getByRole("heading")).toHaveText("gpu");
    await expect(gpu.getByTestId("edit-pool-gpu-nodes")).toHaveText("3 nodes");
    // Its three NodePools exist: Scale sizes them, so each zone shows its replicas with no stepper
    const r760 = gpu.getByTestId("edit-pool-gpu-type-r760-mtl");
    await expect(r760.locator("li[data-by-scale]")).toHaveCount(3);
    await expect(r760.getByRole("spinbutton")).toHaveCount(0);
    await expect(gpu.getByTestId("edit-pool-gpu-config")).toContainText("workers-chrony-configuration");
    await expect(panel.getByTestId("edit-pool--").getByRole("heading")).toHaveText("no name");
    const zoned = YAML.replace(/(name: (r760-mtl-az(\d))-gpu\n)/g, "$1  nodeLabels:\n    topology.kubernetes.io/zone: az$3\n");
    await fillFile(page, zoned);
    await showView(page, "nodepools");
    await expect(panel.getByRole("status")).toHaveCount(0);
    await fillFile(page, zoned.replace("replicas: 0\n  configs:\n  - name: workers-chrony-configuration", "replicas: 0\n  configs:\n  - name: nic-ring-buffer"));
    await showView(page, "nodepools");
    await expect(panel.getByRole("status")).toHaveText(`${AZ[1]}-gpu: another configuration than the first NodePool`);
  });

  test("Edit cluster adds a new NodePool's zone label in one click, and leaves the existing ones as they are", async ({ page }) => {
    await openCluster(page);
    await page.getByRole("button", { name: "Edit" }).click();
    const editor = fileText(page);
    const added = `${YAML}- infraEnvName: ${AZ[2]}\n  name: ${AZ[2]}-b\n  replicas: 1\n`;
    await fillFile(page, added);
    const line = page.getByTestId("edit-nodepool-name-4-zone");
    await expect(line.getByTestId("edit-nodepool-name-4-zone-problem")).toHaveText(
      "A new NodePool labels its Nodes with its zone: add topology.kubernetes.io/zone: az3 to its nodeLabels"
    );
    for (const existing of [0, 1, 2, 3]) await expect(page.getByTestId(`edit-nodepool-name-${existing}-zone`)).toHaveCount(0);
    await line.getByRole("button", { name: "Add its zone label" }).click();
    await expect(editor).toHaveValue(`${added}  nodeLabels: {"topology.kubernetes.io/zone": "az3"}\n`);
    await expect(line).toHaveCount(0);

    await editor.fill(`${added}  nodeLabels:\n    topology.kubernetes.io/zone: az1\n`);
    await expect(line.getByTestId("edit-nodepool-name-4-zone-problem")).toHaveText("Its nodeLabels give topology.kubernetes.io/zone: az1, but its zone is az3");
    await line.getByRole("button", { name: "Set its zone label to az3" }).click();
    await expect(editor).toHaveValue(`${added}  nodeLabels:\n    topology.kubernetes.io/zone: az3\n`);
  });
});

// ── ADR-0075: a cluster of a flavor that names its nodepools ─────────────────

const solrEntry = (z: string, replicas: number) =>
  `- infraEnvName: ${z}\n  name: ${z}-primary\n  replicas: ${replicas}\n  configs:\n  - name: workers-chrony-configuration\n  nodeLabels:\n    topology.kubernetes.io/zone: ${z.slice(-3)}\n`;
const SOLR_HEAD = `owner:\n  merkaz: "1"\nmastertag: 4.16.27-x86_64\nnodepool:\n`;
const SOLR_YAML = `${SOLR_HEAD}${solrEntry(C200[0], 2)}${solrEntry(C200[1], 0)}`;
const SOLR: ClusterDetail = {
  ...DETAIL,
  yaml: SOLR_YAML,
  metadata: { ...DETAIL.metadata, spec_name: "solr", spec_version: "1.0.0" },
  values: { ...DETAIL.values!, nodepools: [filePool(C200[0], `${C200[0]}-primary`, 2), filePool(C200[1], `${C200[1]}-primary`, 0)] },
};
const SOLR_SPEC = named([{ name_suffix: "primary", node_type: "c200-mtl" }, { name_suffix: "replicas", node_type: "c203-mtl" }]);

async function openSolr(page: Page, live: boolean, typesOff = false, spec: SpecEntry = SOLR_SPEC) {
  await openCluster(page, NOT_LINKED, SOLR, async () => {
    await page.route("**/api/day1/specs/solr", (r) => json(r, spec));
    if (!live) return;
    const pools = [
      mockNodePool({ name: `${C200[0]}-primary`, wanted: 2, ready: 2, nodes: mockNodePool().nodes.slice(0, 2) }),
      mockNodePool({ name: `${C200[1]}-primary`, wanted: 0, ready: 0, nodes: [] }),
    ];
    await mockClusterNodes(page, NAME, mockNodes({ hosted_cluster: "prod-zoned-site1-a", node_pools: pools }));
  }, typesOff);
}

/** A zone's cell in Edit cluster's card of nodepool `primary`, by its NodePool's name. */
const cell = (page: Page, name: string) => page.getByTestId(`edit-pool-primary-row-${name}`);
const tooltip = (page: Page) => page.locator('[data-slot="tooltip-content"]');

test.describe("A flavor's logical nodepools on the cluster page (ADR-0075)", () => {
  test("the Node pools card groups them by name and node type, the empty one marked", async ({ page }) => {
    await openSolr(page, true);
    const primary = page.getByTestId("nodepool-pool-primary-c200-mtl");
    await expect(primary).toContainText("Nodepool primary · c200-mtl");
    await expect(primary).toContainText("2 zones, 2 nodes: az1 2 · az2 0, one configuration");
    await expect(page.getByTestId("nodepool-pool-replicas")).toContainText("Nodepool replicas");
    await expect(page.getByTestId("nodepool-pool-replicas")).toContainText("no NodePool: every zone at 0");
    await expect(page.getByTestId("nodepool-row-1-empty")).toHaveText("empty · delete it in Edit cluster");
    await expect(page.getByTestId("nodepool-row-0-empty")).toHaveCount(0);
  });

  test("Edit cluster raises a zone from 0, adds a node type, and deletes only an empty NodePool", async ({ page }) => {
    await openSolr(page, true);
    await page.getByRole("button", { name: "Edit" }).click();
    const editor = fileText(page);
    const primary = page.getByTestId("edit-pool-primary");
    const row = (name: string) => cell(page, name);
    await expect(page.getByTestId("edit-pool-replicas-none")).toHaveText("No NodePool yet · its first is added in YAML");
    await expect(row(`${C200[2]}-primary`)).toHaveAttribute("data-none", "");
    await expect(row(`${C200[2]}-primary`)).toContainText(`Raising adds ${C200[2]}-primary`);
    await expect(row(`${C200[0]}-primary`).getByRole("button", { name: /^Delete NodePool/ })).toHaveCount(0);
    await expect(primary).not.toHaveAttribute("data-changed");

    // A zone at 0 raised: a new NodePool with the nodepool's configuration and its zone label, still stepped
    await row(`${C200[2]}-primary`).getByRole("button", { name: /^One replica more/ }).click();
    await expect(editor).toHaveValue(
      `${SOLR_YAML}- infraEnvName: ${C200[2]}\n  name: ${C200[2]}-primary\n  replicas: 1\n  configs:\n    - name: workers-chrony-configuration\n  nodeLabels:\n    topology.kubernetes.io/zone: az3\n`
    );
    await expect(page.getByTestId("edit-checks")).toHaveCount(0);
    await row(`${C200[2]}-primary`).hover();
    await expect(tooltip(page)).toContainText(`NodePool ${C200[2]}-primary`);
    await expect(tooltip(page)).toContainText("New: merging adds it");
    await expect(row(`${C200[2]}-primary`)).not.toHaveAttribute("data-by-scale");
    await expect(primary).toHaveAttribute("data-changed", "");
    await expect(primary.getByTestId("edit-pool-primary-nodes")).toHaveText("3 nodes");

    // Another node type: its zones at 0 until one is raised
    await primary.getByTestId("edit-pool-primary-add-node-type").click();
    await page.getByRole("option", { name: /^c203-mtl/ }).click();
    await expect(primary.getByTestId("edit-pool-primary-type-c203-mtl").getByRole("spinbutton")).toHaveCount(3);
    await row(`${C203[0]}-primary`).getByRole("button", { name: /^One replica more/ }).click();
    await expect(editor).toHaveValue(new RegExp(`- infraEnvName: ${C203[0]}\\n  name: ${C203[0]}-primary\\n  replicas: 1\\n`));

    // The empty NodePool (0 replicas, no node on the MCE) is deleted from the text
    await row(`${C200[1]}-primary`).getByRole("button", { name: `Delete NodePool ${C200[1]}-primary` }).click();
    await expect(editor).not.toHaveValue(new RegExp(`name: ${C200[1]}-primary`));
    await expect(row(`${C200[1]}-primary`)).toContainText("Deleted: merging removes it");
    await expect(page.getByTestId("edit-nodepool-names-removed")).toHaveText(`Merging deletes ${C200[1]}-primary (empty)`);
    // Raising it back would size the NodePool main has: no stepper, nor a way to Scale it here
    await expect(row(`${C200[1]}-primary`).getByRole("spinbutton")).toHaveCount(0);
    await expect(row(`${C200[1]}-primary`).getByRole("link")).toHaveCount(0);
  });

  // ADR-0075's second 2026-12-18 amendment: Scale sizes an existing NodePool (ADR-0062 decision 5)
  test("Edit cluster shows an existing NodePool's replicas read-only, linking to Scale on the Nodes tab", async ({ page }) => {
    await openSolr(page, true);
    await page.getByRole("button", { name: "Edit" }).click();
    const existing = cell(page, `${C200[0]}-primary`);
    const value = existing.getByTestId(`edit-pool-primary-row-${C200[0]}-primary-size-value`);
    await expect(existing).toHaveAttribute("data-by-scale", "");
    await expect(existing.getByRole("spinbutton")).toHaveCount(0);
    await expect(existing.getByRole("button", { name: /^One replica/ })).toHaveCount(0);
    await expect(value).toHaveText("2");
    await existing.hover();
    await expect(tooltip(page)).toContainText(`NodePool ${C200[0]}-primary`);
    await expect(tooltip(page)).toContainText("Name kept: renaming would replace every node");
    await expect(tooltip(page)).toContainText("Sized by Scale, on the Nodes tab");
    const nodesTab = `/clusters/${NAME}?site=${SITE}&mce=${MCE}&tab=nodes`;
    const scale = existing.getByRole("link", { name: `Scale ${C200[0]}-primary on the Nodes tab (new tab)` });
    await expect(scale).toHaveAttribute("href", nodesTab);
    await expect(scale).toHaveAttribute("target", "_blank");
    // A zone with no NodePool keeps its stepper beside them
    await expect(cell(page, `${C200[2]}-primary`).getByRole("spinbutton")).toHaveValue("0");

    // Changed in YAML (which stays as it is): the block says day1 refuses it
    await fillFile(page, SOLR_YAML.replace("replicas: 2", "replicas: 3"));
    await showView(page, "nodepools");
    await expect(value).toHaveText("3");
    await expect(existing).toHaveAttribute("data-changed", "");
    await expect(existing.locator(":scope > span[hidden]")).toContainText("was 2: day1 refuses this, only Scale sizes it");

    // The link opens the cluster page on its Nodes tab
    await go(page, nodesTab);
    await expect(page.getByRole("tab", { name: "Nodes" })).toHaveAttribute("aria-selected", "true");
  });

  test("Edit cluster offers no delete without live status, and says removing a NodePool with replicas is refused, pointing to Scale", async ({ page }) => {
    await openSolr(page, false);
    await page.getByRole("button", { name: "Edit" }).click();
    await expect(cell(page, `${C200[1]}-primary`)).toContainText("Deleting needs live status");
    await expect(cell(page, `${C200[0]}-primary`)).not.toContainText("Deleting needs live status");
    await expect(page.getByRole("button", { name: /^Delete NodePool/ })).toHaveCount(0);
    await fillFile(page, `${SOLR_HEAD}${solrEntry(C200[1], 0)}`);
    await expect(page.getByTestId("edit-nodepool-names-removed-refused")).toHaveText(
      `NodePool ${C200[0]}-primary has replicas: day1 refuses removing it. Scale it to 0 first.`
    );
    await expect(page.getByTestId("edit-nodepool-names-removed-scale")).toHaveAttribute("href", `/clusters/${NAME}?site=${SITE}&mce=${MCE}&tab=nodes`);
  });

  // ADR-0075's 2026-12-18 amendment: two views of one text
  test("the Nodepools and YAML views edit one text: a change in each is kept across the switch, and sent", async ({ page }) => {
    await openSolr(page, true);
    await page.getByRole("button", { name: "Edit" }).click();
    await expect(fileText(page)).toBeHidden();
    await cell(page, `${C200[2]}-primary`).getByRole("button", { name: /^One replica more/ }).click();
    const raised = `${SOLR_YAML}- infraEnvName: ${C200[2]}\n  name: ${C200[2]}-primary\n  replicas: 1\n  configs:\n    - name: workers-chrony-configuration\n  nodeLabels:\n    topology.kubernetes.io/zone: az3\n`;

    await showView(page, "yaml");
    await expect(page.getByTestId("edit-logical-pools")).toBeHidden();
    await expect(fileText(page)).toHaveValue(raised);
    const typed = raised.replace(`${C200[2]}-primary\n  replicas: 1`, `${C200[2]}-primary\n  replicas: 4`);
    await fileText(page).fill(typed);

    await showView(page, "nodepools");
    await expect(cell(page, `${C200[2]}-primary`).getByRole("spinbutton")).toHaveValue("4");
    await expect(cell(page, `${C200[0]}-primary`).getByTestId(`edit-pool-primary-row-${C200[0]}-primary-size-value`)).toHaveText("2");
    await expect(page.getByTestId("edit-pool-primary-nodes")).toHaveText("6 nodes");

    const patch = page.waitForRequest((req) => req.method() === "PATCH");
    await page.getByRole("button", { name: /review & submit/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();
    expect((await patch).postDataJSON().updated_yaml).toBe(typed);
  });

  test("Add node type takes a typed node type where the hub did not list the MCE's, and the card shows the flavor's locks", async ({ page }) => {
    const locked = named([{ name_suffix: "primary", node_type: "c200-mtl" }, { name_suffix: "replicas", node_type: "c203-mtl" }]);
    locked.spec.day1.locked_paths = ["nodepools[0].configs"];
    await openSolr(page, false, true, locked);
    await page.getByRole("button", { name: "Edit" }).click();
    const primary = page.getByTestId("edit-pool-primary");
    await expect(primary.getByTestId("edit-pool-primary-config").locator("li[data-locked]")).toHaveText(["workers-chrony-configuration, set by flavor solr"]);

    await primary.getByTestId("edit-pool-primary-add-node-type").click();
    await page.getByPlaceholder("Search or type a node type, e.g. c200-mtl").fill("c200-kv2");
    await page.getByRole("option", { name: /^c200-kv2/ }).click();
    await expect(primary.getByTestId("edit-pool-primary-type-c200-kv2").getByRole("spinbutton")).toHaveCount(3);
    await cell(page, "c200-kv2-az2-primary").getByRole("button", { name: /^One replica more/ }).click();
    await expect(fileText(page)).toHaveValue(
      `${SOLR_YAML}- infraEnvName: c200-kv2-az2\n  name: c200-kv2-az2-primary\n  replicas: 1\n  configs:\n    - name: workers-chrony-configuration\n  nodeLabels:\n    topology.kubernetes.io/zone: az2\n`
    );
  });
});
