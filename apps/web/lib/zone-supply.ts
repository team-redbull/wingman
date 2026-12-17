/**
 * Can each zone of a nodepool be filled? (ADR-0072's 2026-12-03 and
 * 2026-12-04 amendments.)
 *
 * Each zone shows its **available servers** (the user, 2026-12-05: "call it
 * Available Servers and count only free Agents in the zone's InfraEnv,
 * herzi's buffer"): the free Agents in its InfraEnv on the MCE, never one
 * herzi labelled used (day1 leaves them out; `null`: not read, no hub or its
 * Agents could not be listed). Its dot compares them with
 * the zone's nodes:
 *
 * - **covered** (green): they cover its nodes;
 * - **short** (red): they do not;
 * - **unknown** (grey): they were not read.
 *
 * server-scan's servers of the node type (what herzi could install) are the
 * footer's line, never part of a zone's number: those it has in each zone,
 * and apart those it has no zone for, which no zoned InfraEnv's pool draw
 * takes (ADR-0072's 2026-12-17 amendment). The needs are the whole form's:
 * every nodepool's nodes of the node type, zone by zone.
 */

import { isNodeTypeName, isUnzoned } from "@/lib/node-types";
import { plural } from "@/lib/utils";
import { formPools, listedType, rowTypes, zoneCounts } from "@/lib/zone-form";
import type { NodeType, NodeTypeServers, NodeTypeZone, ServerSupply } from "@/types";

export type ZoneFill = "covered" | "short" | "unknown";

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
    const types = rowTypes(pool, nodeTypes); // every node type of a logical nodepool (ADR-0075)
    if (types) {
      for (const type of types) {
        const counts = zoneCounts(pool, type);
        type.zones.forEach((zone, j) => add(type.name, zone.zone, counts[j]));
      }
      continue;
    }
    const listed = listedType(pool, nodeTypes);
    const replicas = typeof pool.replicas === "number" ? pool.replicas : Number(pool.replicas);
    if (listed?.zones.length === 1) add(listed.name, listed.zones[0].zone, Number.isInteger(replicas) ? replicas : null);
  }
  return needs;
}

/** A row's name in a sentence: its zone, its unzoned InfraEnv (`c300-mtl`), else "this zone". */
const zoneName = (zone: NodeTypeZone) => zone.zone ?? (isUnzoned(zone.infra_env) ? zone.infra_env : "this zone");

/** server-scan's available servers of the node type it has no zone for: no zoned InfraEnv draws them. */
const noZoneCount = (servers: NodeTypeServers | null): number => (servers ? servers.no_zone.ready + servers.no_zone.needs_fix : 0);

/** What server-scan has of the node type in its zones, in a few words: `5 r760-mtl servers at site1 (3 in az1, 2 in az2), for herzi to install`. */
function serversWords(view: SupplyView): string {
  const where = view.site ? ` at ${view.site}` : "";
  const zoned = (view.servers?.zones ?? []).filter((z) => z.ready > 0);
  const ready = zoned.reduce((n, z) => n + z.ready, 0);
  if (ready === 0) return noZoneCount(view.servers) > 0 ? `no ${view.nodeType} server in a zone${where}` : `no ${view.nodeType} server to install${where}`;
  const split = zoned.map((z) => `${z.ready} in ${z.zone}`).join(", ");
  return `${plural(ready, `${view.nodeType} server`)}${where} (${split}), for herzi to install`;
}

/** Each zone's dot, in `type.zones` order: its available servers against its nodes (`needs`, by zone). */
export function zoneStatuses(type: NodeType, needs: ZoneNeeds): ZoneStatus[] {
  return type.zones.map((zone): ZoneStatus => {
    const n = needs.get(zone.zone) ?? 0;
    const name = zoneName(zone);
    if (n === 0) return { fill: "covered", reason: `No node asked in ${name}.` };
    const available = zone.spares ?? null;
    if (available === null) return { fill: "unknown", reason: `${name} needs ${n}: the available servers in ${zone.infra_env} were not read.` };
    const has = `${name} needs ${n}: ${plural(available, "available server")} in ${zone.infra_env}`;
    return available >= n ? { fill: "covered", reason: `${has}, enough.` } : { fill: "short", reason: `${has}, ${n - available} missing.` };
  });
}

/** The footer's server-scan part: what herzi could install for this node type at the site, or why it is unknown. */
export function supplyLine(view: SupplyView): string {
  if (view.unknown === SPLIT) return "from its available servers only";
  if (!view.known) return `server-scan: ${view.unknown}`;
  const fixes = (view.servers?.zones ?? []).reduce((n, z) => n + z.needs_fix, 0);
  const fix = fixes > 0 ? `; ${plural(fixes, "more needs", "more need")} a fix` : "";
  const noZone = noZoneCount(view.servers);
  const unzoned = noZone > 0 ? `; ${plural(noZone, "has", "have")} no zone in server-scan, so no zoned InfraEnv draws ${noZone === 1 ? "it" : "them"}` : "";
  return `server-scan: ${serversWords(view)}${fix}${unzoned}`;
}
