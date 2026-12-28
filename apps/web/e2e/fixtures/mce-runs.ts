/**
 * Create MCE and Add node for the mocked specs (ADR-0082), typed so a shape
 * change fails `tsc`: the runs read, both starts, an MCE's own nodes, and the
 * free servers a node can be made of. Register them after the dashboard's defaults: mocks match
 * LIFO.
 */

import type { Page, Route } from "@playwright/test";
import type { AddMceNode, CreateMce, MceRun, MceRuns, NodeCandidate, NodeCandidates, OwnNode, OwnNodes } from "../../types";
import { json } from "./api-handlers";
import { DONOR, FREE, LOCKED, R650_NAMES, SICK, SITE1_A } from "./inventory";

export const NEW_MCE = "ocp4-prod-mce-site1-c";
export const R760 = "ocp-r760-mtl-site1-dlfake0701";
export const BY_PATH = "/dev/disk/by-path/pci-0000:00:17.0-ata-1";

export const createRun = (overrides: Partial<MceRun> = {}): MceRun => ({
  workflow_id: `create-upi-cluster-${overrides.mce ?? NEW_MCE}`, kind: "create", mce: NEW_MCE, server_name: null, status: "running",
  phase: "installing", error: null, requested_by: "alice", merge_request_url: null, started_at: null, closed_at: null, ...overrides,
});

export const nodeRun = (overrides: Partial<MceRun> = {}): MceRun => ({
  workflow_id: `add-server-to-upi-${SITE1_A}_${overrides.server_name ?? R760}`, kind: "add_node", mce: SITE1_A, server_name: R760,
  status: "running", phase: "booting", error: null, requested_by: "alice", merge_request_url: null, started_at: null, closed_at: null, ...overrides,
});

const ON = { available: true, detail: null };

/** Both starts available, with these runs. */
export const mceRuns = (runs: MceRun[] = [], overrides: Partial<MceRuns> = {}): MceRuns => ({ create: ON, add_node: ON, runs, ...overrides });

const server = (name: string, reason: string | null = null, overrides: Partial<NodeCandidate> = {}): NodeCandidate => ({
  name, vendor: "dell", model: "PowerEdge R650", health: "HEALTHY", reachable: true, site: "site1", reason, ...overrides,
});

const NODE_SERVERS: NodeCandidates = {
  mce: SITE1_A,
  site: "site1",
  servers: [
    server(LOCKED, "locked by add-server-to-mce"),
    server(SICK, "health CRITICAL: a node must be HEALTHY with a reachable BMC", { health: "CRITICAL", reachable: false }),
    server(FREE),
    server(R760, null, { model: "PowerEdge R760" }),
    server(`${R650_NAMES}dlfake0816`),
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
export type MceStarts = { path: string; body: CreateMce | AddMceNode }[];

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
    const body = route.request().postDataJSON() as CreateMce | AddMceNode;
    starts.push({ path, body });
    if (start) return start(route);
    const id = "server_name" in body ? `add-server-to-upi-${SITE1_A}_${body.server_name}` : `create-upi-cluster-${body.name}`;
    return json(route, { workflow_id: id }, 202);
  });
  return starts;
}
