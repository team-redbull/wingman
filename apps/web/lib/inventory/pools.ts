/**
 * Labels for each MCE's pools, and the MCE the page opens on (ADR-0057). The
 * numbers are day1's (server-scan's counts); nothing is recounted here.
 */

import type { HardwareCount, MceInventory, PoolNames, PoolZone } from "@/types";

/** Whether an MCE has something to show: servers in server-scan, or InfraEnvs to fill. */
const hasPools = (mce: MceInventory): boolean => mce.known || mce.pools.length > 0;

/** The MCE the page shows when none is chosen: the first, in day1's order, with something to show. */
export const firstWithPools = (mces: readonly MceInventory[]): MceInventory | undefined =>
  mces.find(hasPools) ?? mces[0];

/** `dell PowerEdge R650`, or what server-scan gives. */
export function hardwareLabel(hardware: Pick<HardwareCount, "vendor" | "model">): string {
  return [hardware.vendor, hardware.model].filter(Boolean).join(" ") || "Unknown hardware";
}

/** Every MCE's available Agents, summed: the page's one headline number. */
export const totalAvailable = (mces: MceInventory[]): number =>
  mces.reduce((total, mce) => total + mce.available, 0);

/** How a pool draw names its servers: the InfraEnv's labels, never its name; and which zone it takes them from. */
export const POOL_NAMES_HINT =
  "A pool draw takes a free server named ocp-<flavor>-<size>-<site>-…, from the InfraEnv's agentLabels redbull.io/flavor, redbull.io/size and redbull.io/site. The zone is in no server's name: an InfraEnv labelled topology.kubernetes.io/zone takes only the servers server-scan has in that zone, never one with no zone.";

/**
 * The free servers a zoned pool's labels name that server-scan has no zone
 * for, in one plain line: its draw never takes them until an admin sets their
 * zone in server-scan. `null` when there are none, or the pool has no zone.
 */
export function noZoneNote(pool: PoolZone): string | null {
  const n = pool.no_zone;
  if (pool.zone === null || n === 0) return null;
  const [has, them, their] = n === 1 ? ["has", "it", "its"] : ["have", "them", "their"];
  return `${n} more free ${n === 1 ? "server" : "servers"} named for it ${has} no zone in server-scan: a pool draw into ${pool.zone} never takes ${them}. Set ${their} zone in server-scan to count ${them} here.`;
}

/**
 * Why a pool's servers are not known by name, or `null` when its InfraEnv's
 * agentLabels name them: its labels lack one, or its zone label is not
 * `az<N>` (the workflow refuses a pool draw into it), or they were not read
 * (live status off, the MCE unreadable).
 */
export function unnamedReason(pool: PoolNames): string | null {
  if (pool.server_prefix !== null) return null;
  if (pool.label_problems.length > 0) {
    return `Its agentLabels cannot name a pool draw's servers or zone (${pool.label_problems.join("; ")}): the workflow refuses a pool draw into it. Fix them on the InfraEnv, or install servers by name.`;
  }
  return "Wingman could not read this InfraEnv's agentLabels (live status off, or the MCE unreadable), so it does not know its servers' names. The workflow checks the server you name.";
}
