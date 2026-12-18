/**
 * The cluster list and detail pages on the rewritten day1 service (mocked):
 * unlinked clusters have `spec_name: null`, off-convention and unparsable files
 * are flagged (never hidden), drift has four states and unknown is never shown
 * as in sync, live status off (501 FEATURE_DISABLED) is "status is off", and
 * every edit or delete carries the `last_commit_id` it started from.
 */

import { test, expect, type Page, type Route, type Request } from "@playwright/test";
import { fulfillProblem, go, injectAdminAuth, mockDashboardApis, mockMR } from "../fixtures/api-handlers";
import type { ClusterDetail, ClusterDrift, ClusterStatus, DestinationCharts, DriftSummaryItem, InstalledChart } from "../../types";

const SITE = "site1";
const MCE = "ocp4-prod-mce-site1-a";

function listItem(name: string, overrides: Partial<ClusterStatus> = {}): ClusterStatus {
  return {
    name,
    site: SITE,
    mce: MCE,
    phase: "Unknown",
    spec_name: "agent-standard",
    spec_version: "1.0.0",
    created_by: "alice",
    created_at: "2026-11-07T10:00:00+00:00",
    mastertag: "4.16.27-x86_64",
    path: `sites/${SITE}/mces/${MCE}/hostedClusters/${name}.yaml`,
    hosted_cluster: { cluster_name: name.replace(/^ocp4-/, ""), name: `openshift-${name.replace(/^ocp4-/, "")}`, namespace: `hcp-${name.replace(/^ocp4-/, "")}` },
    naming: { follows_convention: true, env: "prod", short_name: "x", sequence: null, problems: [] },
    owner: { merkaz: "1234", anaf: "56", mador: "7" },
    problems: [],
    upgrade_available: null,
    ...overrides,
  };
}

const CLUSTERS: ClusterStatus[] = [
  listItem("ocp4-prod-alpha-site1"),
  listItem("ocp4-prod-bravo-site1"),
  listItem("ocp4-prod-charlie-site1"),
  listItem("ocp4-upgrade-demo", {
    spec_name: null, spec_version: null,
    naming: { follows_convention: false, env: null, short_name: null, sequence: null, problems: ["cluster 'ocp4-upgrade-demo' does not follow ocp4-<env>-<name>-site1[-<seq>]"] },
  }),
  listItem("ocp4-prod-broken-site1", { spec_name: null, spec_version: null, mastertag: null, problems: ["the file is not valid YAML: line 3"] }),
];

const linked = { spec_name: "agent-standard", spec_version: "1.0.0", update: null };
const unlinked = { spec_name: null, spec_version: null, update: null };
const DRIFT_SUMMARY: DriftSummaryItem[] = [
  { name: "ocp4-prod-alpha-site1", site: SITE, mce: MCE, state: "in_sync", is_drifted: false, error: null, ...linked },
  { name: "ocp4-prod-bravo-site1", site: SITE, mce: MCE, state: "drifted", is_drifted: true, error: null, ...linked },
  { name: "ocp4-prod-charlie-site1", site: SITE, mce: MCE, state: "unknown", is_drifted: null, error: "day2 did not answer", ...linked },
  { name: "ocp4-upgrade-demo", site: SITE, mce: "ocp4-mce-workflow-test", state: "not_linked", is_drifted: false, error: null, ...unlinked },
  { name: "ocp4-prod-broken-site1", site: SITE, mce: MCE, state: "not_linked", is_drifted: false, error: null, ...unlinked },
];

const NAME = "ocp4-prod-herzi-site1";
const YAML = 'owner:\n  merkaz: "1"\nmastertag: 4.16.27-x86_64\nnodepool:\n  - infraEnvName: dell\n    replicas: 2\n';
const DETAIL: ClusterDetail = {
  name: NAME,
  site: SITE,
  mce: MCE,
  yaml: YAML,
  gitlab_url: "https://gitlab.example.com/gitops-day1/platform-config/-/blob/main/x.yaml",
  path: `sites/${SITE}/mces/${MCE}/hostedClusters/${NAME}.yaml`,
  last_commit_id: "0c904bfafde4c4ed24416190ea224ee25cdcf738",
  metadata: {
    spec_name: "agent-standard", spec_version: "1.0.0", created_by: "alice", created_at: "2026-11-07T10:00:00+00:00",
    site: SITE, mce: MCE, variables: {}, immutable_paths: [],
    requested_addons: [{ team: "redbull", name: "cluster-roles", version: "main", override_values: { replicas: 2 } }],
  },
  values: {
    owner: { merkaz: "1", anaf: "2", mador: "3" },
    mastertag: "4.16.27-x86_64",
    platform: "agent",
    nodepools: [{ name: null, infra_env_name: "dell", replicas: 2, allow_deletion: false, configs: ["worker-chrony"], node_labels: {}, tuning_config: null }],
    network: { vlan_id: null, dhcp_network: null, segment: null },
    cluster_name: null,
    automation_keys: [],
  },
  hosted_cluster: { cluster_name: "prod-herzi-site1", name: "openshift-prod-herzi-site1", namespace: "hcp-prod-herzi-site1" },
  naming: { follows_convention: true, env: "prod", short_name: "herzi", sequence: null, problems: [] },
  mce_default_mastertag: "4.16.27-x86_64",
  problems: [],
  segments_manager: null,
};

/** The id day2 resolves the bare name to; writes use it. */
const HOSTED_ID = `hosted:${SITE}:prod:${MCE}:${NAME}`;
const CLUSTER_ROLES: InstalledChart = {
  team: "redbull",
  name: "cluster-roles",
  version: "release-1",
  override_values: { replicas: 1 },
  parse_errors: [],
  gitlab_url: "https://gitlab.example.com/sigs/redbull/-/tree/main/x",
  source: "cluster",
  path: `sites/${SITE}/prod/mces/${MCE}/${NAME}/cluster-roles`,
  override_path: `sites/${SITE}/prod/mces/${MCE}/${NAME}/cluster-roles/values.yaml`,
  last_commit_id: "5ca1ab1e5ca1ab1e5ca1ab1e5ca1ab1e5ca1ab1e",
  pinned: false,
  deploy: {
    app_name: `redbull-${NAME}-cluster-roles-deploy`, argo: MCE, namespace: "gitops-redbull",
    repo_url: "https://gitlab.example.com/redbull/helm-charts/cluster-roles.git", target_revision: "release-1", path: ".",
    release_name: "cluster-roles", destination: NAME, destination_namespace: "cluster-roles", sync_policy: {}, auto_sync: false,
  },
  warnings: [],
};

/** `GET /api/day2/clusters/{name}/addons?mce=`, what the detail page prefetches. */
function charts(installed: InstalledChart[] = []): DestinationCharts {
  return {
    cluster: NAME, mce: MCE, id: HOSTED_ID, kind: "hosted", site: SITE, env: "prod", ocp_version: "4.16.27",
    installed, excluded: [], warnings: [], argocd_note: "",
  };
}

function drift(overrides: Partial<ClusterDrift> = {}): ClusterDrift {
  return {
    cluster: NAME, site: SITE, mce: MCE, state: "in_sync", is_drifted: false,
    spec_name: "agent-standard", spec_version: "1.0.0", current_spec_version: "1.0.0",
    value_drift: [], addon_drift: [], version_differences: [], error: null, update: null, ...overrides,
  };
}

async function statusOff(page: Page) {
  await page.route("**/api/day1/clusters/bulk-status", (r: Route) =>
    fulfillProblem(r, 501, "FEATURE_DISABLED", "Live cluster status is disabled in this deployment (CLUSTER_STATUS_ENABLED=false).")
  );
  await page.route(/\/api\/day1\/clusters\/[^/]+\/status\?/, (r: Route) =>
    fulfillProblem(r, 501, "FEATURE_DISABLED", "Live cluster status is disabled in this deployment (CLUSTER_STATUS_ENABLED=false).")
  );
}

test.describe("Cluster list", () => {
  test.beforeEach(async ({ page }) => {
    await injectAdminAuth(page);
    await mockDashboardApis(page);
    await page.route("**/api/day1/clusters", (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(CLUSTERS) })
    );
    await page.route("**/api/day1/clusters/drift-summary", (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(DRIFT_SUMMARY) })
    );
    await statusOff(page);
  });

  test("shows every drift state, and unknown is never in sync", async ({ page }) => {
    await go(page, "/clusters");

    const row = (name: string) => page.getByTestId(`cluster-row-${name}`);
    await expect(row("ocp4-prod-alpha-site1")).toContainText("In sync · v1.0.0");
    await expect(row("ocp4-prod-bravo-site1")).toContainText("Drifted");
    await expect(row("ocp4-prod-charlie-site1")).toContainText("Unknown");
    await expect(row("ocp4-prod-charlie-site1")).not.toContainText("In sync");
    await expect(row("ocp4-upgrade-demo")).toContainText("No flavor");
  });

  test("filters by drift state with separate counts", async ({ page }) => {
    await go(page, "/clusters");

    await page.getByRole("button", { name: /^Unknown\s*1$/ }).click();
    await expect(page.getByTestId("cluster-row-ocp4-prod-charlie-site1")).toBeVisible();
    await expect(page.getByTestId("cluster-row-ocp4-prod-alpha-site1")).not.toBeVisible();
    await expect(page.getByRole("button", { name: /^No flavor\s*2$/ })).toBeVisible();
  });

  test("flags off-convention names and unreadable files instead of hiding them", async ({ page }) => {
    await go(page, "/clusters");

    await expect(page.getByTestId("cluster-row-ocp4-upgrade-demo").getByTestId("cluster-off-convention")).toBeVisible();
    await expect(page.getByTestId("cluster-row-ocp4-prod-broken-site1").getByTestId("cluster-unreadable")).toBeVisible();
    await expect(page.getByText("2 flagged")).toBeVisible();
  });

  test("live status off shows a dash, not an error", async ({ page }) => {
    await go(page, "/clusters");

    const status = page.getByTestId("cluster-row-ocp4-prod-alpha-site1").locator("td").nth(1);
    await expect(status).toHaveText("—");
    await expect(page.getByText("Error")).toHaveCount(0);
  });

  test("prefetches no cluster or flavor page as it loads", async ({ page }) => {
    await go(page, "/");
    const prefetched: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.searchParams.has("_rsc") && /^\/(clusters|specs)\/(?!new$)/.test(url.pathname)) prefetched.push(url.pathname);
    });
    await page.goto("/clusters");
    const row = page.getByTestId("cluster-row-ocp4-prod-alpha-site1");
    await expect(row.getByRole("link", { name: "ocp4-prod-alpha-site1" })).toBeVisible();
    await expect(row.getByRole("link", { name: "agent-standard" })).toBeVisible();
    // Next.js prefetches a bare <Link> as soon as it is on screen; give it the time it would take.
    await page.waitForTimeout(1_000);
    expect(prefetched).toEqual([]);
  });
});

test.describe("Cluster detail", () => {
  async function openDetail(
    page: Page, clusterDrift: ClusterDrift = drift(), installed: InstalledChart[] = [], detail: ClusterDetail = DETAIL
  ) {
    await injectAdminAuth(page);
    await mockDashboardApis(page);
    await statusOff(page);
    await page.route(`**/api/day1/clusters/${NAME}?**`, (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(detail) })
    );
    await page.route(`**/api/day1/clusters/${NAME}/drift?**`, (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(clusterDrift) })
    );
    await page.route(`**/api/day2/clusters/${NAME}/history?**`, (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route(`**/api/day2/clusters/${NAME}/addons?**`, (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(charts(installed)) })
    );
    await page.route("**/api/day2/addons", (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await go(page, `/clusters/${NAME}?site=${SITE}&mce=${MCE}`);
  }

  test("shows the file's values, the HostedCluster, and a pending VLAN", async ({ page }) => {
    await openDetail(page);

    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    await expect(page.getByText("openshift-prod-herzi-site1")).toBeVisible();
    await expect(page.getByText("hcp-prod-herzi-site1")).toBeVisible();
    await expect(page.getByText("1 / 2 / 3")).toBeVisible();
    // vlanId and dhcp_values are written by the provision-cluster workflow, never by Wingman
    await expect(page.getByText("pending")).toHaveCount(2);
    await expect(page.getByText(DETAIL.path ?? "")).toBeVisible();
    await expect(page.getByText("cluster-roles")).toBeVisible();
  });

  // segments-manager's UI reads no URL parameters, so the card opens the UI, names
  // the cluster to search for (with a copy button), and links its search API's JSON.
  // Day1 builds both URLs; the page never assembles them (the API note's §5).
  const SEGMENTS_MANAGER = {
    url: "https://segments-manager.example/",
    search_url: `https://segments-manager.example/api/segments/search?q=${NAME}`,
  };

  /** Replace the clipboard: `writeText` records what it is given, or refuses when `refuse`. */
  async function stubClipboard(page: Page, { refuse = false }: { refuse?: boolean } = {}) {
    await page.addInitScript((refuseWrites: boolean) => {
      const copied: string[] = [];
      (window as unknown as { __copied: string[] }).__copied = copied;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            if (refuseWrites) throw new DOMException("denied", "NotAllowedError");
            copied.push(text);
          },
        },
      });
    }, refuse);
  }

  test("with segments-manager on, the HostedCluster card links to its UI and to the cluster's segment as JSON", async ({ page }) => {
    await stubClipboard(page);
    await openDetail(page, drift(), [], { ...DETAIL, segments_manager: SEGMENTS_MANAGER });

    const card = page.getByTestId("segments-manager");
    const ui = card.getByRole("link", { name: "Segments Manager" });
    await expect(ui).toHaveAttribute("href", SEGMENTS_MANAGER.url);
    await expect(ui).toHaveAttribute("target", "_blank");
    await expect(ui).toHaveAttribute("rel", "noopener noreferrer");
    await expect(card.getByTestId("segments-manager-search")).toHaveText(NAME);
    await expect(card).toContainText(`search for ${NAME}`);

    const segment = card.getByRole("link", { name: "this cluster's segment (JSON)" });
    await expect(segment).toHaveAttribute("href", SEGMENTS_MANAGER.search_url);
    await expect(segment).toHaveAttribute("target", "_blank");
    await expect(segment).toHaveAttribute("rel", "noopener noreferrer");

    await card.getByRole("button", { name: `Copy ${NAME}` }).click();
    await expect(card.getByRole("status")).toHaveText("Copied");
    expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([NAME]);
  });

  test("a clipboard that refuses says so, and the name stays on the card", async ({ page }) => {
    await stubClipboard(page, { refuse: true });
    await openDetail(page, drift(), [], { ...DETAIL, segments_manager: SEGMENTS_MANAGER });

    const card = page.getByTestId("segments-manager");
    await card.getByRole("button", { name: `Copy ${NAME}` }).click();
    await expect(card.getByRole("status")).toHaveText("Could not copy");
    await expect(card.getByTestId("segments-manager-search")).toHaveText(NAME);
  });

  test("with segments-manager off, the HostedCluster card has no link to it", async ({ page }) => {
    await openDetail(page);

    await expect(page.getByText("HostedCluster & network")).toBeVisible();
    await expect(page.getByText("hcp-prod-herzi-site1")).toBeVisible();
    await expect(page.getByTestId("segments-manager")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /segments manager|segment \(json\)/i })).toHaveCount(0);
  });

  test("an edit is sent with the last_commit_id it started from", async ({ page }) => {
    await openDetail(page);
    const patch = page.waitForRequest((req: Request) => req.method() === "PATCH");
    await page.route(`**/api/day1/clusters/${NAME}?**`, async (r: Route) => {
      if (r.request().method() === "PATCH") {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockMR({ iid: 51, title: `[Wingman/Day1] Modify cluster ${NAME}` })) });
      } else {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(DETAIL) });
      }
    });

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Cluster file").fill(YAML.replace("replicas: 2", "replicas: 3"));
    await page.getByRole("button", { name: /review & submit/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();

    const body = (await patch).postDataJSON();
    expect(body.last_commit_id).toBe(DETAIL.last_commit_id);
    expect(body.updated_yaml).toContain("replicas: 3");
    await expect(page.getByText("Modify MR !51 opened")).toBeVisible();
  });

  test("a stale edit (409) is not retried: the page offers a reload", async ({ page }) => {
    await openDetail(page);
    await page.route(`**/api/day1/clusters/${NAME}?**`, async (r: Route) => {
      if (r.request().method() === "PATCH") {
        await fulfillProblem(r, 409, "REVISION_CONFLICT", "the cluster file changed since 0c904bfa");
      } else {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(DETAIL) });
      }
    });

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Cluster file").fill(`${YAML}# changed\n`);
    await page.getByRole("button", { name: /review & submit/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();

    const alert = page.getByRole("alert").filter({ hasText: "changed since you opened it" });
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "Reload" }).click();
    await expect(alert).not.toBeVisible();
    await expect(page.getByLabel("Cluster file")).not.toBeVisible();
  });

  // ADR-0075: day1 refuses an edit that breaks a lock of the cluster's flavor, one problem per lock
  test("an edit that breaks the flavor's locks is refused, each lock listed, and the edit kept", async ({ page }) => {
    const locks = [
      'owner.anaf: flavor agent-standard v1.0.0 locks it to "2"; change the flavor instead (a new version reaches this cluster through its own merge request)',
      "nodepool[0].configs (prod-herzi-site1-dell): flavor agent-standard v1.0.0 locks it to [worker-chrony]; change the flavor instead (a new version reaches this cluster through its own merge request)",
    ];
    await openDetail(page);
    await page.route(`**/api/day1/clusters/${NAME}?**`, async (r: Route) => {
      if (r.request().method() === "PATCH") {
        await fulfillProblem(r, 422, "VALIDATION_ERROR", "the edit is not valid", { problems: locks });
      } else {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(DETAIL) });
      }
    });

    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const notice = page.getByTestId("editing-flavor");
    await expect(notice).toHaveText("Follows agent-standard v1.0.0 · its locked values can't change here");
    await expect(notice.getByRole("link", { name: "agent-standard" })).toHaveAttribute("href", "/specs/agent-standard");
    const edited = YAML.replace('merkaz: "1"', 'merkaz: "1"\n  anaf: "9"');
    await page.getByLabel("Cluster file").fill(edited);
    await page.getByRole("button", { name: /review & submit/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();

    const alert = page.getByRole("alert").filter({ hasText: "The change was refused" });
    await expect(alert).toBeVisible();
    for (const line of locks) await expect(alert.getByText(line)).toBeVisible();
    await expect(page.getByLabel("Cluster file")).toHaveValue(edited);
  });

  test("a delete carries last_commit_id", async ({ page }) => {
    await openDetail(page);
    const del = page.waitForRequest((req: Request) => req.method() === "DELETE");
    await page.route(`**/api/day1/clusters/${NAME}?**`, async (r: Route) => {
      if (r.request().method() === "DELETE") {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockMR({ iid: 52 })) });
      } else {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(DETAIL) });
      }
    });

    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();

    const url = new URL((await del).url());
    expect(url.searchParams.get("last_commit_id")).toBe(DETAIL.last_commit_id);
    expect(url.searchParams.get("mce")).toBe(MCE);
  });

  test("the delete dialog shows the delete-cluster workflow as not available yet", async ({ page }) => {
    await openDetail(page);
    await page.getByRole("button", { name: "Delete" }).click();

    const panel = page.getByRole("dialog").getByTestId("delete-workflow");
    await expect(panel.getByText("Not available yet", { exact: true })).toBeVisible();
    await expect(panel.getByText("Release the network segment")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Start delete workflow" })).toBeDisabled();
    // The MR delete still works meanwhile
    await expect(page.getByRole("dialog").getByRole("button", { name: /confirm/i })).toBeEnabled();
  });

  test("once the workflow exists, an admin starts it by typing the cluster name", async ({ page }) => {
    await openDetail(page);
    let run: unknown = null;
    await page.route(`**/api/day1/clusters/${NAME}/delete-workflow**`, async (r: Route) => {
      if (r.request().method() === "POST") {
        run = { workflow_id: `delete-hosted-cluster-${NAME}`, status: "running", phase: "draining", error: null };
        await r.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(run) });
      } else {
        await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ run }) });
      }
    });
    const started = page.waitForRequest((req: Request) => req.method() === "POST" && req.url().includes("/delete-workflow"));

    await page.getByRole("button", { name: "Delete" }).click();
    const panel = page.getByRole("dialog").getByTestId("delete-workflow");
    const start = panel.getByRole("button", { name: "Start delete workflow" });
    await expect(panel.getByText("Not available yet", { exact: true })).toHaveCount(0);
    await expect(start).toBeDisabled();
    await panel.getByRole("textbox", { name: /cluster name/i }).fill(NAME);
    await start.click();

    expect((await started).postDataJSON()).toEqual({ confirm: true });
    await expect(panel.getByTestId("delete-workflow-run")).toContainText("draining");
  });

  test("unknown drift says why and is not shown as in sync", async ({ page }) => {
    await openDetail(page, drift({ state: "unknown", is_drifted: null, error: "day2 did not answer: timeout" }));

    await page.getByRole("tab", { name: "Drift" }).click();
    await expect(page.getByText("could not be determined")).toBeVisible();
    await expect(page.getByText("day2 did not answer: timeout")).toBeVisible();
    await expect(page.getByText(/in sync/i)).toHaveCount(0);
  });

  test("a cluster of an older flavor version is checked against its own version, and the newer one is an update", async ({ page }) => {
    await openDetail(page, drift({ spec_version: "1.0.0", current_spec_version: "1.1.0", update: { version: "1.1.0", merge_request: null } }));

    await page.getByRole("tab", { name: "Drift" }).click();
    await expect(page.getByText("The cluster holds every value agent-standard v1.0.0 locks and has every add-on it lists.")).toBeVisible();
    await expect(page.getByTestId("drift-compared-with")).toHaveText("Compared with agent-standard v1.0.0, the version this cluster is on.");
    await expect(page.getByTestId("flavor-update")).toContainText("agent-standard v1.1.0 is out. No merge request moves this cluster to it yet.");
  });

  test("drifted addons are fixed with the values requested at create; with no value drift there is no sync", async ({ page }) => {
    await openDetail(page, drift({
      state: "drifted", is_drifted: true,
      addon_drift: [{ addon_name: "cluster-roles", team: "redbull", reason: "missing", expected_version: "main", override_values: { replicas: 2 } }],
    }));
    const install = page.waitForRequest((req: Request) => req.method() === "POST" && req.url().includes("/addons/redbull/cluster-roles"));
    await page.route(`**/api/day2/clusters/${encodeURIComponent(HOSTED_ID)}/addons/redbull/cluster-roles`, (r: Route) =>
      r.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(mockMR({ iid: 9, repo: "day2", team: "redbull" })) })
    );

    await page.getByRole("tab", { name: "Drift" }).click();
    await expect(page.getByText("The cluster has drifted from agent-standard v1.0.0: 1 add-on is missing.")).toBeVisible();
    await expect(page.getByText(/sync yaml/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sync to flavor" })).toHaveCount(0);
    await page.getByRole("button", { name: "Install" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confirm/i }).click();

    // Addressed by the id day2 resolved the name to, not by name and ?mce=
    const request = await install;
    expect(new URL(request.url()).pathname).toBe(`/api/day2/clusters/${encodeURIComponent(HOSTED_ID)}/addons/redbull/cluster-roles`);
    // At the add-on's revision: day2 refuses another version unless it is an emergency pin (ADR-0025)
    expect(request.postDataJSON()).toEqual({ override_values: { replicas: 2 } });
    await expect(page.getByText("Fix MR !9 opened")).toBeVisible();
  });

  test("another version than the spec names is information, not drift, and has no fix", async ({ page }) => {
    let writes = 0;
    page.on("request", (req: Request) => {
      if (["POST", "PUT"].includes(req.method()) && req.url().includes("/addons/")) writes += 1;
    });
    await openDetail(page, drift({
      version_differences: [{ addon_name: "cluster-roles", team: "redbull", spec_version: "main", installed_version: "release-1" }],
    }), [CLUSTER_ROLES]);

    await page.getByRole("tab", { name: "Drift" }).click();
    await expect(page.getByText(/has every add-on it lists\./)).toBeVisible();
    await expect(page.getByText("release-1 installed · flavor names main")).toBeVisible();
    await expect(page.getByText(/not drift/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /^(install|update|fix)/i })).toHaveCount(0);
    expect(writes).toBe(0);
  });

  test("the Addons link opens the cluster's charts, narrowed by its MCE", async ({ page }) => {
    await openDetail(page);
    await expect(page.getByRole("main").getByRole("link", { name: "Addons" })).toHaveAttribute(
      "href", `/clusters/${NAME}/addons?mce=${MCE}`
    );
  });

  test("the charts page reads the listing the detail page prefetched", async ({ page }) => {
    let listings = 0;
    page.on("request", (req: Request) => {
      if (new URL(req.url()).pathname === `/api/day2/clusters/${NAME}/addons`) listings += 1;
    });
    await page.route(`**/api/day2/clusters/${NAME}?**`, (r: Route) =>
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          id: HOSTED_ID, kind: "hosted", name: NAME, site: SITE, env: "prod", mce: MCE, ocp_version: "4.16.27",
          argo: MCE, teams: ["redbull"], in_day1: true, warnings: [],
        }),
      })
    );
    await page.route("**/api/day2/gitlab-info", (r: Route) =>
      r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ gitlab_url: "https://gitlab.example.com", sigs_group_path: "sigs", sigs_group_url: "https://gitlab.example.com/groups/sigs" }),
      })
    );
    await openDetail(page, drift(), [CLUSTER_ROLES]);
    await expect.poll(() => listings).toBe(1);

    await page.getByRole("main").getByRole("link", { name: "Addons" }).click();
    await page.waitForURL(`**/clusters/${NAME}/addons?mce=${MCE}`);
    await expect(page.getByTestId("installed-redbull-cluster-roles")).toBeVisible();
    expect(listings).toBe(1);
  });

  test("a file that does not parse is shown with its problems", async ({ page }) => {
    await injectAdminAuth(page);
    await mockDashboardApis(page);
    await statusOff(page);
    const broken: ClusterDetail = { ...DETAIL, values: null, problems: ["the file is not valid YAML: line 3, column 1"] };
    await page.route(`**/api/day1/clusters/${NAME}?**`, (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(broken) })
    );
    await page.route(`**/api/day1/clusters/${NAME}/drift?**`, (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(drift()) })
    );
    await page.route(`**/api/day2/**`, (r: Route) =>
      r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ installed: [] }) })
    );
    await go(page, `/clusters/${NAME}?site=${SITE}&mce=${MCE}`);

    await expect(page.getByText("The cluster file does not parse")).toBeVisible();
    await expect(page.getByText("line 3, column 1")).toBeVisible();
  });

  test("an unknown cluster is a not-found page, not a blank one", async ({ page }) => {
    await injectAdminAuth(page);
    await mockDashboardApis(page);
    await page.route("**/api/day1/clusters/ocp4-prod-gone-site1**", (r: Route) =>
      fulfillProblem(r, 404, "NOT_FOUND", "cluster 'ocp4-prod-gone-site1' does not exist")
    );
    await go(page, "/clusters/ocp4-prod-gone-site1");

    await expect(page.getByText(/does not exist/).first()).toBeVisible();
  });
});
