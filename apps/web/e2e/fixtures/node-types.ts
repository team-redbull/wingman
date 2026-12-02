import type { Page, Route } from "@playwright/test";
import { infraEnvName, parseInfraEnvName, splitInfraEnv } from "../../lib/node-types";
import type { FleetNodeType, MceZones, NodeType } from "../../types";

/**
 * An MCE's InfraEnvs (`GET /mces/{mce}/infraenvs`, Edit cluster's list), its
 * node types (`GET /mces/{mce}/node-types`, the create form's, ADR-0072) and
 * its zones (`GET /mces/{mce}/zones`, since 3.73.0): one route for the three,
 * so a spec names the InfraEnvs once. `infraEnvsBody` answers as day1 does
 * with live status (the hub's InfraEnvs, every zone confirmed);
 * `statusOffBody` as it does without (ADR-0072's 2026-12-02 amendment).
 */
export const INFRA_ENVS = /\/api\/day1\/mces\/[^/]+\/(infraenvs|node-types|zones)(\?.*)?$/;

/** The architecture's three AZs: day1's `DAY1_DEFAULT_ZONES`. */
const DEFAULT_ZONES = ["az1", "az2", "az3"];

const STATUS_OFF =
  "Live status is off (CLUSTER_STATUS_ENABLED=false): the MCE's InfraEnvs are not read, so its node types and zones come from the day1 repo.";

const pathOf = (route: Route) => new URL(route.request().url()).pathname;
const mceOf = (route: Route) => decodeURIComponent(pathOf(route).split("/")[4] ?? "");

/** The node types `names` make, as day1 groups the hub's: by the name less its zone, the zone from the name. */
function nodeTypesOf(names: readonly string[]): NodeType[] {
  const types = new Map<string, NodeType>();
  for (const name of names) {
    const { nodeType, zone } = splitInfraEnv(name);
    const type = types.get(nodeType) ?? { name: nodeType, zones: [], source: "hub" };
    type.zones.push({ zone, infra_env: name, confirmed: true });
    types.set(nodeType, type);
  }
  return [...types.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The hub's zones: those its InfraEnvs name. */
function hubZones(route: Route, names: readonly string[]): MceZones {
  const zones = [...new Set(names.map((n) => splitInfraEnv(n).zone).filter((z): z is string => z !== null))].sort();
  const seen = (zone: string) => names.filter((n) => splitInfraEnv(n).zone === zone).map((n) => `InfraEnv ${n}`);
  return {
    mce: mceOf(route), site: "site1", source: "hub", unread: null, detail: null,
    zones: zones.map((zone) => ({ zone, confirmed: true, seen_in: seen(zone) })),
  };
}

/** What the route answers for `names` with live status: the names themselves, the node types they make, or their zones. */
export function infraEnvsBody(route: Route, names: readonly string[]): unknown {
  const path = pathOf(route);
  if (path.endsWith("/node-types")) return nodeTypesOf(names);
  if (path.endsWith("/zones")) return hubZones(route, names);
  return names;
}

/** day1's node types without the hub: those `named` make, each of the convention spread over `zones`, none confirmed. */
function repoNodeTypes(named: readonly string[], zones: readonly string[]): NodeType[] {
  const types = new Map<string, NodeType>();
  for (const name of [...named].sort()) {
    const parsed = parseInfraEnvName(name);
    const type = parsed ? `${parsed.flavor}-${parsed.size}` : name;
    if (types.has(type)) continue;
    const spread = parsed ? zones.map((z) => ({ zone: z, infra_env: infraEnvName(type, z), confirmed: false })) : [{ zone: null, infra_env: name, confirmed: false }];
    types.set(type, { name: type, zones: spread, source: "day1" });
  }
  return [...types.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * What the route answers with live status off (day1 3.73): the node types the
 * MCE's cluster files `named`, spread over `zones` (the default zones unless
 * a spec gives the site's), none confirmed; `/infraenvs` is still a 501.
 */
function statusOffBody(route: Route, named: readonly string[] = [], zones: readonly string[] = DEFAULT_ZONES): { status: number; body: unknown } {
  const path = pathOf(route);
  if (path.endsWith("/node-types")) return { status: 200, body: repoNodeTypes(named, zones) };
  if (path.endsWith("/zones")) {
    const body: MceZones = {
      mce: mceOf(route), site: "site1", source: "day1", unread: "status-off", detail: STATUS_OFF,
      zones: zones.map((zone) => ({ zone, confirmed: false, seen_in: ["DAY1_DEFAULT_ZONES"] })),
    };
    return { status: 200, body };
  }
  const problem = { type: "/problems/feature-disabled", title: "Feature Disabled", status: 501, code: "FEATURE_DISABLED", detail: "Live cluster status is disabled", instance: path, request_id: "req_1", details: {} };
  return { status: 501, body: problem };
}

/** Answer the MCE reads as day1 does with live status off (`statusOffBody`). */
export function fulfillStatusOff(route: Route, named: readonly string[] = [], zones: readonly string[] = DEFAULT_ZONES) {
  const { status, body } = statusOffBody(route, named, zones);
  return route.fulfill({ status, contentType: status === 200 ? "application/json" : "application/problem+json", body: JSON.stringify(body) });
}

/** The fleet's node types (`GET /node-types`, the flavor editor's suggestions); none unless a spec gives them. */
export async function mockFleetNodeTypes(page: Page, types: readonly FleetNodeType[] = []) {
  await page.route(/\/api\/day1\/node-types(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(types) })
  );
}

/**
 * Every spec's default (`mockDashboardApis`): live status off, so the MCE
 * reads answer from day1's repo with no node type named and the default
 * zones, and the fleet has no node type. A spec that reads an MCE routes
 * `INFRA_ENVS` itself (routes match last first).
 */
export async function mockNodeTypesOff(page: Page) {
  await page.route(INFRA_ENVS, (route) => fulfillStatusOff(route));
  await mockFleetNodeTypes(page);
}
