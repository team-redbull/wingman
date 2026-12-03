/**
 * A node type off the naming convention split by its Agents' zone labels
 * (ADR-0073, mocked), on the create form:
 * - the split on, the hub read: `hp-gen11-site1-64c` (an InfraEnv per
 *   hardware type) is a node type in the zones its Agents carry, az1 to az3,
 *   one replicas row each with its NodePool `<InfraEnv>-<zone>[-<suffix>]` and
 *   its Agents (free, bound), a warning when a zone has fewer free Agents than
 *   its replicas; the request gives each zone's InfraEnv and zone, and the
 *   review's file has each NodePool's zone selector;
 * - the split off: one NodePool on the InfraEnv, as in 3.73.0;
 * - the split on without the hub, or with no Agent labelled: one NodePool,
 *   and the form says why.
 * Invented names only.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import { injectAdminAuth, mockDashboardApis, mockMachineConfigs, placementAnswer } from "../fixtures/api-handlers";
import { INFRA_ENVS } from "../fixtures/node-types";
import { ClusterNewPage } from "../pages/cluster-new.page";
import type { CreateClusterRequest, Mce, MceZones, NodeType, SpecEntry, TemplateField } from "../../types";

const SITE = "site1";
const MCE = "ocp4-prod-mce-site1-a";
const HP = "hp-gen11-site1-64c";
const ZONE = "topology.kubernetes.io/zone";
const SCREENSHOTS = process.env.ZONE_SPLIT_SCREENSHOTS;

const SCHEMA: TemplateField[] = [
  {
    name: "nodepools",
    type: "list",
    required: true,
    fields: [
      { name: "infra_env", type: "string", required: true, example: HP },
      { name: "name_suffix", type: "string", required: false, default: "" },
      { name: "replicas", type: "string", required: false, default: 2 },
    ],
  },
];

const FLAVOR: SpecEntry = {
  apiVersion: "wingman.io/v1",
  kind: "ClusterSpec",
  metadata: { name: "hp", description: "One nodepool", version: "1.0.0", labels: {} },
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

/** What day1 answers: split (the hub read, Agents by zone), one zone (off, or none labelled), or from its repo. */
type Mode = "split" | "off" | "unlabelled" | "no-hub";

const SPLIT: NodeType = {
  name: HP,
  zones: [
    { zone: "az1", infra_env: HP, confirmed: true, agents: { total: 3, free: 2, bound: 1 }, spares: 2 },
    { zone: "az2", infra_env: HP, confirmed: true, agents: { total: 2, free: 1, bound: 1 }, spares: 1 },
    { zone: "az3", infra_env: HP, confirmed: true, agents: { total: 1, free: 1, bound: 0 }, spares: 1 },
  ],
  source: "hub",
  zone_label: true,
  unzoned_agents: 1,
};

function nodeTypes(mode: Mode): NodeType[] {
  if (mode === "split") return [SPLIT];
  const hub = mode !== "no-hub";
  const one: NodeType = { name: HP, zones: [{ zone: null, infra_env: HP, confirmed: hub, agents: null }], source: hub ? "hub" : "day1" };
  return [{ ...one, zone_label: false, unzoned_agents: mode === "unlabelled" ? 4 : null }];
}

function zones(mode: Mode): MceZones {
  const hub = mode !== "no-hub";
  return {
    mce: MCE, site: SITE, source: hub ? "hub" : "day1", unread: hub ? null : "status-off",
    detail: hub ? null : "Live status is off (CLUSTER_STATUS_ENABLED=false).",
    zones: (mode === "split" ? ["az1", "az2", "az3"] : []).map((zone) => ({ zone, confirmed: true, seen_in: [`Agents of InfraEnv ${HP}`] })),
    zone_label_split: mode !== "off",
  };
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** The preview day1 renders for a request: each zone's NodePool with its selector and zone label. */
function previewOf(request: CreateClusterRequest): string {
  const pools = (request.variables.nodepools as Record<string, unknown>[]).flatMap((pool) => {
    const suffix = typeof pool.name_suffix === "string" && pool.name_suffix ? `-${pool.name_suffix}` : "";
    if (!Array.isArray(pool.zones)) return [`  - infraEnvName: ${String(pool.infra_env)}\n    name: ${String(pool.infra_env)}${suffix}\n    replicas: ${String(pool.replicas)}`];
    return (pool.zones as { infra_env: string; zone: string; replicas: number }[]).map((z) =>
      [
        `  - infraEnvName: ${z.infra_env}`,
        `    name: ${z.infra_env}-${z.zone}${suffix}`,
        `    replicas: ${z.replicas}`,
        `    matchAgentLabels: {"${ZONE}": "${z.zone}"}`,
        `    nodeLabels: {"${ZONE}": "${z.zone}"}`,
      ].join("\n")
    );
  });
  return `mastertag: 4.16.27-x86_64\nnodepool:\n${pools.join("\n")}\n`;
}

async function openCreate(page: Page, mode: Mode) {
  const previews: CreateClusterRequest[] = [];
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/specs/template/schema**", (r) => json(r, SCHEMA));
  await page.route(INFRA_ENVS, (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith("/node-types")) return json(r, nodeTypes(mode));
    if (path.endsWith("/zones")) return json(r, zones(mode));
    return json(r, [HP]);
  });
  await page.route("**/api/day1/machine-configs", (r) => json(r, mockMachineConfigs));
  await page.route(/\/api\/day1\/mces(\?.*)?$/, (r) => json(r, MCES));
  await page.route("**/api/day2/addons", (r) => json(r, []));
  await page.route("**/api/day1/specs", (r) => json(r, [FLAVOR]));
  await page.route("**/api/day1/sites", (r) => json(r, [SITE]));
  await page.route("**/api/day1/placement**", (r) => json(r, placementAnswer(new URL(r.request().url()).searchParams)));
  await page.route("**/api/day1/clusters/name-suggestion**", (r) =>
    json(r, { name: "ocp4-prod-hp-site1-a", env: "prod", short_name: "hp", sequence: "a", problems: [] })
  );
  await page.route("**/api/day1/clusters/preview", (r) => {
    const request = r.request().postDataJSON() as CreateClusterRequest;
    previews.push(request);
    return json(r, { yaml: previewOf(request), path: `sites/${SITE}/mces/${MCE}/hostedClusters/ocp4-prod-hp-site1-a.yaml` });
  });
  const form = new ClusterNewPage(page);
  await form.goto();
  await form.chooseSpec("hp");
  await form.place({ site: SITE, env: "prod", version: "4.16.27" });
  return { form, previews };
}

const row = (page: Page, zone: string) => page.getByTestId(`nodepool-0-zone-${HP}-${zone}`);
const sent = (previews: CreateClusterRequest[]) => (previews.at(-1)?.variables.nodepools as Record<string, unknown>[])[0];

test.describe("A node type split by its Agents' zone labels", () => {
  test("on, with the hub: a row per zone with its spares and dot, its NodePool and Agents behind the disclosure; the request and the file carry each zone", async ({ page }) => {
    const { form, previews } = await openCreate(page, "split");
    await form.nodeType(0).click();
    await expect(form.option(new RegExp(`^${HP}`))).toContainText("zones by Agent label · az1 · az2 · az3");
    await form.option(new RegExp(`^${HP}`)).click();

    const note = page.getByTestId("nodepool-0-herzi");
    await expect(note).toHaveText(`herzi orders no server for ${HP} while a NodePool selects one of its zones.`);
    await expect(page.getByTestId("nodepool-0-supply")).toHaveText("from its free Agents only");
    await expect(page.getByTestId(`nodepool-0-zone-${HP}-az1-spares`)).toHaveText("2 spares");
    const fill = (zone: string) => page.getByTestId(`nodepool-0-zone-${HP}-${zone}-fill`);
    await expect(fill("az1")).toHaveAttribute("data-fill", "spares");
    await expect(fill("az2")).toHaveAttribute("data-fill", "short");
    await expect(fill("az2")).toHaveAccessibleName(
      `az2: short of servers. az2 has 1 spare (free Agents kept for repairs) for its 2: herzi orders no server for an InfraEnv split by its Agents' zones, so its free Agents are all it has.`
    );
    await row(page, "az2").getByRole("spinbutton").fill("1");
    await expect(fill("az2")).toHaveAttribute("data-fill", "spares");
    await row(page, "az3").getByRole("spinbutton").fill("0");
    await expect(fill("az3")).toHaveAttribute("data-fill", "covered");
    await page.getByLabel("Nodepool 1 name suffix").fill("gpu");
    await page.getByTestId("nodepool-0-nodepools-toggle").click();
    await expect(page.getByTestId(`nodepool-0-nodepool-${HP}-az3`)).toContainText(
      `${HP}-az3-gpu on InfraEnv ${HP}, taking its Agents labelled ${ZONE}=az3; its Nodes labelled zone az3`
    );
    await expect(page.getByTestId(`nodepool-0-zone-${HP}-az1-agents`)).toHaveText("3 Agents in az1 · 2 free · 1 bound");
    await expect(page.getByTestId("nodepool-0-unzoned")).toHaveText(`1 Agent of ${HP} carries no zone label: no NodePool takes it.`);
    await expect(page.getByTestId("nodepool-0-name-preview")).toContainText(`${HP}-az1-gpu, ${HP}-az2-gpu, ${HP}-az3-gpu`);
    await expect(page.getByTestId("nodepool-0-zones-total")).toContainText("3 nodes in 3 zones");
    if (SCREENSHOTS) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.getByTestId("nodepool-0-zones").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SCREENSHOTS}/create-zone-label-split.png` });
    }

    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toEqual({
      name_suffix: "gpu",
      node_type: HP,
      zones: [
        { infra_env: HP, zone: "az1", replicas: 2 },
        { infra_env: HP, zone: "az2", replicas: 1 },
        { infra_env: HP, zone: "az3", replicas: 0 },
      ],
    });
    await form.reviewDialog.getByRole("button", { name: /ocp4-prod-hp-site1-a\.yaml/ }).click();
    for (const zone of ["az1", "az2", "az3"]) {
      await expect(form.reviewDialog).toContainText(`name: ${HP}-${zone}-gpu`);
      await expect(form.reviewDialog).toContainText(`matchAgentLabels: {"${ZONE}": "${zone}"}`);
    }
    await expect(form.reviewDialog.getByTestId("unchecked-infra-envs")).toHaveCount(0);
    if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/review-zone-label-split.png` });
  });

  test("off: the InfraEnv is one NodePool, as before, and nothing more is said", async ({ page }) => {
    const { form, previews } = await openCreate(page, "off");
    await form.pickNodeType(0, HP);
    await expect(page.getByTestId("nodepool-0-zones")).toHaveCount(0);
    await expect(page.getByTestId("nodepool-0-zones-note")).toHaveText("In one zone on this MCE (one zone): one NodePool.");
    await expect(page.getByTestId("nodepool-0-zone-split")).toHaveCount(0);
    await expect(page.getByTestId("nodepool-0-one-nodepool-why")).toHaveCount(0);
    await form.review();
    await expect(form.reviewDialog).toBeVisible();
    expect(sent(previews)).toMatchObject({ infra_env: HP, replicas: 2 });
    expect(sent(previews)).not.toHaveProperty("zones");
  });

  test("on without the hub, or with no Agent labelled: one NodePool, and the form says why", async ({ page }) => {
    await openCreate(page, "no-hub").then(({ form }) => form.pickNodeType(0, HP));
    await expect(page.getByTestId("nodepool-0-one-nodepool-why")).toHaveText(
      "One NodePool on the whole InfraEnv: splitting it by its Agents' zones needs the MCE read, and live status is off."
    );
    await expect(page.getByTestId("nodepool-0-zones")).toHaveCount(0);

    await page.unrouteAll({ behavior: "ignoreErrors" });
    await openCreate(page, "unlabelled").then(({ form }) => form.pickNodeType(0, HP));
    await expect(page.getByTestId("nodepool-0-one-nodepool-why")).toHaveText(
      `One NodePool on the whole InfraEnv: none of its 4 Agents carries ${ZONE}.`
    );
  });
});
