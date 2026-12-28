/**
 * Create MCE and Add nodes for the mocked specs (ADR-0082), typed so a shape
 * change fails `tsc`: the runs read, both starts, an MCE's own nodes, and the
 * free servers a node can be made of. Register them after the dashboard's defaults: mocks match
 * LIFO.
 */

import type { Page, Route } from "@playwright/test";
import type { AddMceNodes, AddServersResult, CreateMce, MceRun, MceRuns, MceValues, NodeCandidate, NodeCandidates, OwnNode, OwnNodes } from "../../types";
import { json } from "./api-handlers";
import { DONOR, FREE, LOCKED, R650_NAMES, SICK, SITE1_A } from "./inventory";

export const NEW_MCE = "ocp4-prod-mce-site1-c";
export const R760 = "ocp-r760-mtl-site1-dlfake0701";
export const BY_PATH = "/dev/disk/by-path/pci-0000:00:17.0-ata-1";

export const createRun = (overrides: Partial<MceRun> = {}): MceRun => ({
  workflow_id: `create-upi-cluster-${overrides.mce ?? NEW_MCE}`, kind: "create", mce: NEW_MCE, server_name: null, pool: null, status: "running",
  phase: "installing", error: null, requested_by: "alice", merge_request_url: null, started_at: null, closed_at: null, ...overrides,
});

export const nodeRun = (overrides: Partial<MceRun> = {}): MceRun => ({
  workflow_id: `add-server-to-upi-${SITE1_A}_${overrides.server_name ?? R760}`, kind: "add_node", mce: SITE1_A, server_name: R760, pool: null,
  status: "running", phase: "booting", error: null, requested_by: "alice", merge_request_url: null, started_at: null, closed_at: null, ...overrides,
});

const ON = { available: true, detail: null };

/** Both starts available, with these runs. */
export const mceRuns = (runs: MceRun[] = [], overrides: Partial<MceRuns> = {}): MceRuns => ({ create: ON, add_node: ON, runs, ...overrides });

const SITE1_B = "ocp4-prod-mce-site1-b";
const mceFile = (mce: string, values: MceValues["values"], overrides: Partial<MceValues> = {}): MceValues => ({ site: "site1", mce, values, problem: null, ...overrides });

/** What day1's Customer MCEs set: site1's two agree but on their version, and only b sets a mirror; site2's has a zone of its own. */
const MCE_VALUES: MceValues[] = [
  mceFile(SITE1_A, { mastertag: "4.16.27-x86_64", dns: { zone: "example.internal" }, certificate: { mceName: SITE1_A }, disableProxy: true }),
  mceFile(SITE1_B, { mastertag: "4.17.58-x86_64", dns: { zone: "example.internal" }, certificate: { mceName: SITE1_B }, extraImageRegistries: ["registry-dr.example.internal"] }),
  mceFile("ocp4-prod-mce-site2-a", { mastertag: "4.18.56-x86_64", dns: { zone: "site2.example.internal", site: "site2" } }, { site: "site2" }),
];

/** Route the MCEs' values; a `Handler` answers itself. */
export async function mockMceValues(page: Page, values: MceValues[] | Handler = MCE_VALUES) {
  await page.route("**/api/day1/mce-values", (route) => (typeof values === "function" ? values(route) : json(route, values)));
}

const server = (name: string, reason: string | null = null, overrides: Partial<NodeCandidate> = {}): NodeCandidate => ({
  name, vendor: "dell", model: "PowerEdge R650", health: "HEALTHY", reachable: true, site: "site1",
  server_type: name.split("-")[1], zone: "az1", reason, ...overrides,
});

/** A run of a pick from `r650-mtl-az1`, before it has a server. */
export const pickRun = (slot: number, overrides: Partial<MceRun> = {}): MceRun =>
  nodeRun({ workflow_id: `add-server-to-upi-${SITE1_A}_r650-mtl-az1_${slot}`, server_name: null, pool: "r650-mtl-az1", phase: null, ...overrides });

const started = (body: AddMceNodes): AddServersResult => {
  const names = "server_names" in body ? body.server_names : Array.from({ length: body.count }, () => null);
  const runs = names.map((server_name, n) => ({
    workflow_id: `add-server-to-upi-${SITE1_A}_${server_name ?? n + 1}`, status: "started", server_name, slot: server_name ? null : n + 1, error: null,
  }));
  return { started: runs.length, already_running: 0, failed: 0, runs };
};

const NODE_SERVERS: NodeCandidates = {
  mce: SITE1_A,
  site: "site1",
  servers: [
    server(LOCKED, "locked by add-server-to-mce"),
    server(SICK, "health CRITICAL: a node must be HEALTHY with a reachable BMC", { health: "CRITICAL", reachable: false }),
    server(FREE),
    server(R760, null, { model: "PowerEdge R760" }),
    server(`${R650_NAMES}dlfake0816`, null, { zone: null }),
    server(DONOR, "in maintenance"),
  ],
};

export const ownNode = (name: string, overrides: Partial<OwnNode> = {}): OwnNode => ({
  name, role: "worker", state: "ready", pods: 60, allocatable_pods: 250, ...overrides,
});

/** The MCE read itself: two workers, one cordoned, and a control-plane node. */
export const ownNodes = (overrides: Partial<OwnNodes> = {}): OwnNodes => ({
  mce: SITE1_A, source: "hub", detail: null,
  nodes: [ownNode("worker-0", { pods: 210 }), ownNode("worker-1", { state: "cordoned", pods: 0 }), ownNode("master-0", { role: "control-plane" })],
  ...overrides,
});

/** Route an MCE's own nodes; `read` is asked again on each call, so a test may change them. */
export async function mockOwnNodes(page: Page, read: () => OwnNodes | Handler) {
  await page.route("**/api/day1/mces/*/nodes", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const body = read();
    return typeof body === "function" ? body(route) : json(route, body);
  });
}

/** What the page sent, in order: the path and the body. */
export type MceStarts = { path: string; body: CreateMce | AddMceNodes }[];

type Handler = (route: Route) => Promise<void> | void;

/**
 * Route both starts and the reads: `read` is asked again on each call, so a
 * test may change it (a `Handler` answers itself); `start` answers either
 * start in place of its `202`.
 */
export async function mockMceRuns(
  page: Page, read: () => MceRuns | Handler, { start, servers = NODE_SERVERS }: { start?: Handler; servers?: NodeCandidates | Handler } = {}
): Promise<MceStarts> {
  const starts: MceStarts = [];
  await page.route("**/api/day1/mce-runs", (route) => {
    const body = read();
    return typeof body === "function" ? body(route) : json(route, body);
  });
  await page.route("**/api/day1/mces/*/node-candidates", (route) => (typeof servers === "function" ? servers(route) : json(route, servers)));
  await page.route(/\/api\/day1\/(sites\/[^/]+\/mces|mces\/[^/]+\/nodes)$/, (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON() as CreateMce | AddMceNodes;
    starts.push({ path, body });
    if (start) return start(route);
    return json(route, "root_device" in body ? started(body) : { workflow_id: `create-upi-cluster-${body.name}` }, 202);
  });
  return starts;
}
