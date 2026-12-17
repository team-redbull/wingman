/**
 * Inventory Management mocks (docs/notes/2026-11-13-inventory-management-api.md),
 * typed so a shape change fails `tsc`. Made up: two MCEs at site1, one with
 * servers no one InfraEnv's agentLabels name and an InfraEnv that lacks them,
 * one whose pools come from its cluster files (their servers' names unknown),
 * one MCE server-scan does not know; a pool's servers with a ready one, one
 * that needs a fix, a locked one and one in maintenance; runs of both
 * origins, one failed. Names follow the platform's naming convention.
 */

import type { Page, Route } from "@playwright/test";
import { fulfillProblem, injectAdminAuth, injectViewerAuth, json, mockDashboardApis } from "./api-handlers";
import type {
  AddServersRequest,
  AddServersResult,
  Candidate,
  Candidates,
  InventoryOverview,
  InventoryRun,
  InventoryRuns,
} from "../../types";

export const SITE1_A = "ocp4-prod-mce-site1-a";
export const R650 = "r650-mtl-az1";
/** What R650's agentLabels name its servers (flavor r650, size mtl, site site1). */
export const R650_NAMES = "ocp-r650-mtl-site1-";
export const FREE = `${R650_NAMES}dlfake0811`;
export const LOCKED = `${R650_NAMES}dlfake0812`;
export const DONOR = `${R650_NAMES}dlfake0813`;
/** CRITICAL and unreachable: offered, but a pool draw never picks it (needs a fix). */
export const SICK = `${R650_NAMES}dlfake0815`;
/** An InfraEnv made before the convention: its agentLabels name no servers. */
export const UNLABELLED = "hp-gen12-site1-64c-512gb";
export const UNLABELLED_PROBLEMS = ["redbull.io/flavor is missing", "redbull.io/size is missing", "redbull.io/site is missing"];
export const SITE1_B = "ocp4-prod-mce-site1-b";
/** The one InfraEnv site1-b's cluster files name: its own list, and so its labels, could not be read. */
export const SITE1_B_POOL = "r760-mtl-az1";
/** server-scan names no server on it, and its InfraEnvs are unknown. */
export const SITE1_C = "ocp4-prod-mce-site1-c";
/** herzi's mark on a used Agent (ADR-0065's amendment): such a free Agent is never available. */
export const HERZI_LABEL = "redbull.io/claimed";

export const OVERVIEW: InventoryOverview = {
  mces: [
    {
      site: "site1", mce: SITE1_A, known: true, servers: 16, in_clusters: 10, available: 6, usable: 5,
      ready: 1, needs_fix: 1, total: 8,
      pools: [
        { infra_env: UNLABELLED, available: 0, usable: 0, ready: null, needs_fix: null, total: 0, hardware: [],
          server_prefix: null, zone: null, no_zone: 0, label_problems: UNLABELLED_PROBLEMS, used: [], herzi: { ignored: false, paused: false, blocked_until: null, no_hardware_since: null } },
        { infra_env: R650, available: 2, usable: 1, ready: 1, needs_fix: 1, total: 4, server_prefix: R650_NAMES, zone: "az1", no_zone: 0, label_problems: [],
          hardware: [{ vendor: "dell", model: "PowerEdge R650", available: 2, usable: 1 }], used: [], herzi: { ignored: false, paused: false, blocked_until: null, no_hardware_since: null } },
        { infra_env: null, available: 4, usable: 4, ready: null, needs_fix: null, total: 4, server_prefix: null, zone: null, no_zone: 0, label_problems: [],
          hardware: [{ vendor: "dell", model: "PowerEdge R760", available: 4, usable: 4 }], used: [], herzi: { ignored: false, paused: false, blocked_until: null, no_hardware_since: null } },
      ],
      infra_envs: [UNLABELLED, R650],
      infra_envs_error: null, infra_envs_from: "mce",
      used: 0, used_error: null, unguarded: [],
    },
    {
      site: "site1", mce: "ocp4-prod-mce-site1-b", known: true, servers: 4, in_clusters: 0, available: 4, usable: 4,
      ready: 0, needs_fix: 0, total: 4,
      pools: [{ infra_env: SITE1_B_POOL, available: 0, usable: 0, ready: null, needs_fix: null, total: 0, hardware: [],
                server_prefix: null, zone: null, no_zone: 0, label_problems: [], used: [], herzi: { ignored: false, paused: false, blocked_until: null, no_hardware_since: null } }],
      infra_envs: [SITE1_B_POOL], infra_envs_from: "day1",
      infra_envs_error: "HubUnavailable: MCE 'ocp4-prod-mce-site1-b' hub API unreachable",
      used: null, used_error: null, unguarded: [],
    },
    {
      site: "site1", mce: SITE1_C, known: false, servers: 0, in_clusters: 0, available: 0, usable: 0,
      ready: 0, needs_fix: 0, total: 0, pools: [], infra_envs: [], infra_envs_error: null, infra_envs_from: "mce",
      used: 0, used_error: null, unguarded: [],
    },
  ],
  add_servers: { available: true, detail: null },
  runs: { available: true, detail: null },
  used_labels: { keys: [HERZI_LABEL], source: "herzi" },
};

const candidate = (name: string, overrides: Partial<Candidate> = {}): Candidate => ({
  id: `srv_${name.slice(-4)}`, name, vendor: "dell", model: "PowerEdge R650", health: "HEALTHY",
  lock: null, offered: true, why_not: null, ready: true, health_problems: [], max_health: "HEALTHY", ...overrides,
});

export const CANDIDATES: Candidates = {
  mce: SITE1_A,
  infra_env: R650,
  server_prefix: R650_NAMES,
  zone: "az1",
  no_zone: 0,
  label_problems: [],
  candidates: [
    candidate(FREE),
    candidate(SICK, { health: "CRITICAL", ready: false, health_problems: ["health CRITICAL"], max_health: "CRITICAL" }),
    candidate(LOCKED, {
      offered: false, ready: false, max_health: null,
      why_not: "locked by add-server-to-mce until 2026-11-13T18:00:00+00:00",
      lock: { holder: "add-server-to-mce", mce: "ocp4-prod-mce-site1-b", infra_env: R650, expires_at: "2026-11-13T18:00:00+00:00" },
    }),
    candidate(DONOR, { offered: false, ready: false, why_not: "in maintenance", max_health: null }),
  ],
};

const run = (overrides: Partial<InventoryRun>): InventoryRun => ({
  workflow_id: `add-server-to-mce-${SITE1_A}_${R650}_1`, status: "running", started_at: "2026-11-13T12:00:00+00:00",
  closed_at: null, mce: SITE1_A, infra_env: R650, slot: 1, server_name: null, origin: "pool", phase: "acquiring-server",
  error: null, health_checks_waived: [], ...overrides,
});

const RUNS: InventoryRuns = {
  runs: [
    run({ phase: "waiting-for-agent", server_name: `${R650_NAMES}dlfake0701` }),
    run({
      workflow_id: `add-server-to-mce-ocp4-prod-mce-site1-b_${LOCKED.toLowerCase()}`, mce: "ocp4-prod-mce-site1-b",
      infra_env: null, slot: null, origin: "named", server_name: LOCKED, status: "failed", phase: "reserving-server",
      error: "ServerReservedError: held by another add-server-to-mce run",
    }),
  ],
};

export const STARTED: AddServersResult = {
  started: 2, already_running: 0, failed: 0,
  runs: [
    { workflow_id: `add-server-to-mce-${SITE1_A}_${R650}_2`, status: "started", server_name: null, slot: 2, error: null },
    { workflow_id: `add-server-to-mce-${SITE1_A}_${R650}_3`, status: "started", server_name: null, slot: 3, error: null },
  ],
};

type Handler = (route: Route) => Promise<void> | void;
type Answer<T> = T | Handler;
const answer = <T>(body: Answer<T>, status = 200) => (route: Route) =>
  typeof body === "function" ? (body as Handler)(route) : json(route, body, status);

/** What the page sent: every add-servers body and the path it went to, in order. */
export interface InventoryCalls {
  starts: AddServersRequest[];
  paths: string[];
}

/**
 * Sign in (as a viewer if asked), mock the dashboard's reads and day1's
 * Inventory routes. Register a test's own routes after this: mocks match LIFO.
 */
export async function setUpInventory(
  page: Page,
  {
    overview = OVERVIEW,
    runs = RUNS,
    candidates = CANDIDATES,
    start = STARTED,
    viewer = false,
  }: {
    overview?: Answer<InventoryOverview>;
    runs?: Answer<InventoryRuns>;
    candidates?: Answer<Candidates>;
    start?: Answer<AddServersResult>;
    viewer?: boolean;
  } = {}
): Promise<InventoryCalls> {
  const calls: InventoryCalls = { starts: [], paths: [] };
  await injectAdminAuth(page);
  if (viewer) await injectViewerAuth(page);
  await mockDashboardApis(page);
  await page.route("**/api/day1/inventory", answer(overview));
  await page.route("**/api/day1/inventory/runs", answer(runs));
  await page.route("**/api/day1/inventory/mces/*/infra-envs/*/candidates", answer(candidates));
  await page.route("**/api/day1/inventory/mces/*/infra-envs/*/add-servers", (route) => {
    calls.starts.push(route.request().postDataJSON() as AddServersRequest);
    calls.paths.push(new URL(route.request().url()).pathname);
    return answer(start, 202)(route);
  });
  return calls;
}

/** day1's answers when the page cannot be shown. */
export const off: Handler = (route) =>
  fulfillProblem(route, 501, "FEATURE_DISABLED", "Inventory Management is not set up in this deployment: SERVER_SCAN_URL is empty.");
