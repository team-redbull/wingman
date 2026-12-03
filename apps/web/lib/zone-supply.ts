/**
 * Can each zone of a nodepool be filled? (ADR-0072's 2026-12-03 amendment.)
 *
 * A new cluster's nodes are servers herzi installs from server-scan into the
 * MCE's pools; the MCE's free Agents in a zone are its **spares**, kept for
 * repairs (the user, 2026-12-03: "there always should be servers inside each
 * infraenv"). So each zone's dot asks server-scan first:
 *
 * - **covered** (green): server-scan has enough servers of the node type for
 *   that zone's nodes; while server-scan records no zone, for the cluster's
 *   nodes of that node type at the site, every zone alike;
 * - **spares** (amber): server-scan does not, but the zone's spares would
 *   cover its nodes (taking the repair buffer);
 * - **short** (red): not even that;
 * - **unknown** (grey): server-scan was not read (or cannot name the node
 *   type: only the naming convention's appear in server names) and the
 *   spares do not settle it.
 *
 * A server server-scan places in a zone counts for that zone only; one in no
 * zone ("any zone", every server until server-scan records zones) may fill
 * any zone's shortfall. The needs are the whole form's: every nodepool's
 * nodes of the node type, zone by zone.
 */

import { isNodeTypeName } from "@/lib/node-types";
import { plural } from "@/lib/utils";
import { formPools, listedType, spreadType, zoneCounts } from "@/lib/zone-form";
import type { NodeType, NodeTypeServers, ServerSupply } from "@/types";

export type ZoneFill = "covered" | "spares" | "short" | "unknown";

/** One zone's dot and why, in one line. */
export interface ZoneStatus {
  fill: ZoneFill;
  reason: string;
}

/** What server-scan says of one node type at the MCE's site. */
export interface SupplyView {
  nodeType: string;
  site: string | null;
  /** server-scan answered, and the node type's servers carry its name: the counts are server-scan's. */
  known: boolean;
  /** Why the counts are unknown; `null` when they are known. */
  unknown: string | null;
  /** Its servers at the site; `null` when server-scan lists none (or is not known). */
  servers: NodeTypeServers | null;
}

/** A zone's nodes, by zone name (`null`: a zone with no name). */
export type ZoneNeeds = ReadonlyMap<string | null, number>;

const OFF_CONVENTION = "server-scan's server names carry only node types of the naming convention (<flavor>-<mtl|kv<cpu>>)";
const SPLIT = "herzi orders no server for an InfraEnv split by its Agents' zones, so its free Agents are all it has";

/** server-scan's view of `type` at the site the read was asked for. */
export function supplyFor(type: NodeType, supply: ServerSupply | null | undefined): SupplyView {
  const view = { nodeType: type.name, site: supply?.site ?? null, servers: null };
  if (type.zone_label) return { ...view, known: false, unknown: SPLIT };
  if (!isNodeTypeName(type.name)) return { ...view, known: false, unknown: OFF_CONVENTION };
  if (!supply) return { ...view, known: false, unknown: "server-scan is being read" };
  if (!supply.read) return { ...view, known: false, unknown: supply.detail ?? "server-scan could not be read" };
  return { ...view, known: true, unknown: null, servers: supply.node_types.find((t) => t.node_type === type.name) ?? null };
}

/**
 * The cluster's nodes of each node type, zone by zone: a spread nodepool's
 * zones, and a one-zone nodepool's replicas in its zone. Nodepools whose node
 * type the MCE does not list are left out.
 */
export function clusterNeeds(form: Record<string, unknown>, nodeTypes: readonly NodeType[] | null | undefined): Map<string, Map<string | null, number>> {
  const needs = new Map<string, Map<string | null, number>>();
  const add = (type: string, zone: string | null, count: number | null) => {
    if (count === null || count <= 0) return;
    const zones = needs.get(type) ?? new Map<string | null, number>();
    zones.set(zone, (zones.get(zone) ?? 0) + count);
    needs.set(type, zones);
  };
  for (const pool of formPools(form)) {
    const spread = spreadType(pool, nodeTypes);
    if (spread) {
      const counts = zoneCounts(pool, spread);
      spread.zones.forEach((zone, j) => add(spread.name, zone.zone, counts[j]));
      continue;
    }
    const listed = listedType(pool, nodeTypes);
    const replicas = typeof pool.replicas === "number" ? pool.replicas : Number(pool.replicas);
    if (listed?.zones.length === 1) add(listed.name, listed.zones[0].zone, Number.isInteger(replicas) ? replicas : null);
  }
  return needs;
}

const zoneReady = (servers: NodeTypeServers | null, zone: string | null) =>
  servers?.zones.find((z) => z.zone === zone)?.ready ?? 0;

/** Whether server-scan's servers fill each zone: its own zone's first, then those in no zone for every shortfall at once. */
function filledByServerScan(type: NodeType, needs: ZoneNeeds, view: SupplyView): Map<string | null, boolean> {
  const shortfall = new Map(type.zones.map((z) => [z.zone, Math.max(0, (needs.get(z.zone) ?? 0) - zoneReady(view.servers, z.zone))]));
  const anyZone = view.servers?.any_zone.ready ?? 0;
  const all = [...shortfall.values()].reduce((sum, n) => sum + n, 0) <= anyZone;
  return new Map([...shortfall].map(([zone, short]) => [zone, view.known && (short === 0 || all)]));
}

const zoneName = (zone: string | null) => zone ?? "this zone";

/** What server-scan has of the node type, in a few words: `7 r760-mtl servers at site1, any zone`. */
function serversWords(view: SupplyView): string {
  const where = view.site ? ` at ${view.site}` : "";
  const servers = view.servers;
  if (!servers || servers.ready === 0) return `no ${view.nodeType} server to install${where}`;
  const zoned = servers.zones.filter((z) => z.ready > 0).map((z) => `${z.ready} in ${z.zone}`);
  const anyZone = servers.any_zone.ready;
  const split = zoned.length > 0 ? ` (${[...zoned, ...(anyZone > 0 ? [`${anyZone} any zone`] : [])].join(", ")})` : ", any zone";
  return `${plural(servers.ready, `${view.nodeType} server`)}${where}${split}`;
}

/**
 * Each zone's dot, in `type.zones` order. `needs` are the cluster's nodes of
 * `type` by zone; a zone's spares are its free Agents on the MCE (`null`:
 * not read).
 */
export function zoneStatuses(type: NodeType, needs: ZoneNeeds, view: SupplyView): ZoneStatus[] {
  const filled = filledByServerScan(type, needs, view);
  const total = [...needs.values()].reduce((sum, n) => sum + n, 0);
  const asked = (zone: string | null) => needs.get(zone) ?? 0;
  return type.zones.map((zone): ZoneStatus => {
    const n = asked(zone.zone);
    const name = zoneName(zone.zone);
    const spares = zone.spares ?? null;
    if (n === 0) return { fill: "covered", reason: `No node asked in ${name}.` };
    const has = `server-scan has ${serversWords(view)}`;
    if (filled.get(zone.zone)) return { fill: "covered", reason: `${has}, for the cluster's ${plural(total, "node")}: herzi installs them.` };
    const sparesWords = spares === null ? "its spares were not read" : `${plural(spares, "spare")} (free Agents kept for repairs) for its ${n}`;
    if (spares !== null && spares >= n) {
      const first = view.known ? `${has}, short of the cluster's ${total}` : type.zone_label ? view.unknown : `server-scan unknown: ${view.unknown}`;
      return { fill: "spares", reason: `${first}; ${name}'s ${sparesWords} would cover it.` };
    }
    if (view.known) return { fill: "short", reason: `${has}, short of the cluster's ${total}; ${name} has ${sparesWords}.` };
    // A split InfraEnv's free Agents are all it gets: short of them, its NodePool waits (ADR-0073)
    if (type.zone_label && spares !== null) return { fill: "short", reason: `${name} has ${sparesWords}: ${view.unknown}.` };
    return { fill: "unknown", reason: `server-scan unknown (${view.unknown}); ${name} has ${sparesWords}.` };
  });
}

/** The footer's server-scan part: what herzi could install for this node type at the site, or why it is unknown. */
export function supplyLine(view: SupplyView): string {
  if (view.unknown === SPLIT) return "from its free Agents only";
  if (!view.known) return `server-scan: ${view.unknown}`;
  const servers = view.servers;
  const fix = servers && servers.needs_fix > 0 ? `; ${plural(servers.needs_fix, "more needs", "more need")} a fix` : "";
  const what = servers && servers.ready > 0 ? `${serversWords(view)}, for herzi to install` : serversWords(view);
  return `server-scan: ${what}${fix}`;
}
