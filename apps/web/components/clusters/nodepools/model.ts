/**
 * The Nodepools tab's pure part (ADR-0078): the cluster file's logical
 * nodepools as they are now (each zone a NodePool the file has: a zone at 0
 * has none, and one is added in Edit), the health live status gives each
 * zone, and which card a scale run belongs on.
 */

import { poolViews, type Entry, type PoolView } from "@/components/clusters/edit-nodepools/model";
import type { NodePoolStatus, ScaleRun } from "@/types";

/** The file's logical nodepools, their rows the NodePools it has (`edit-nodepools/model.ts` without the MCE's empty zones). */
export function livePools(entries: Entry[], names: readonly string[] | null): PoolView[] {
  return poolViews(entries, names, null, {}).pools;
}

/** The NodePools the logical nodepools' zones show, by name: the rest are shown as before. */
export function zoneNames(pools: readonly PoolView[]): Set<string> {
  return new Set(pools.flatMap((pool) => pool.types.flatMap((type) => type.rows.map((row) => row.name))).filter(Boolean));
}

/** The logical nodepool a NodePool is a zone of; `null` for none. */
export function poolOf(pools: readonly PoolView[], nodepool: string | null): PoolView | null {
  if (!nodepool) return null;
  return pools.find((pool) => pool.types.some((type) => type.rows.some((row) => row.name === nodepool))) ?? null;
}

/** A zone's health as live status reads its NodePool: its ready and wanted nodes, and a tone for its dot. */
export interface Health {
  tone: "ready" | "short" | "problem" | "updating";
  ready: number;
  desired: number;
  /** Its problems, and what an update rolls, in the hub's words. */
  detail: string[];
}

export function healthOf(status: NodePoolStatus | undefined): Health | null {
  if (!status) return null;
  const { ready_replicas: ready, desired_replicas: desired, problems, updating } = status;
  const detail = [...problems, ...(updating ? [`Updating its ${updating}`] : [])];
  const tone = problems.length > 0 ? "problem" : updating ? "updating" : ready < desired ? "short" : "ready";
  return { tone, ready, desired, detail };
}

/** Each NodePool's live status, by name; empty while live status is off or unread. */
export function statusByName(pools: readonly NodePoolStatus[] | undefined): ReadonlyMap<string, NodePoolStatus> {
  return new Map((pools ?? []).map((pool) => [pool.name, pool]));
}

/**
 * The NodePool a run scales: its result's once it has one (at its end), else
 * the one this page started it for (a running run does not say which).
 */
export function runNodepool(run: ScaleRun | null, started: string | null): string | null {
  if (!run) return null;
  return run.result?.nodepool ?? started;
}
