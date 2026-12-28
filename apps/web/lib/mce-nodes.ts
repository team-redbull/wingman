/**
 * An MCE's or a seed's own nodes on its page (ADR-0082): the servers on
 * their way in, and how many there are in a few words. Pure: nothing is read
 * here.
 */

import { runTone } from "@/lib/inventory/runs";
import { shownRun } from "@/lib/new-mce";
import type { MceRun, OwnNode, OwnNodes } from "@/types";

const startedAt = (run: MceRun): number => (run.started_at ? Date.parse(run.started_at) : 0) || 0;

/**
 * The runs that add a node to `mce`, one per server, its newest: those going,
 * and for a day those that ended without their server being a node yet.
 */
export function joiningRuns(runs: readonly MceRun[], mce: string, nodes: readonly OwnNode[], now: number): MceRun[] {
  const joined = new Set(nodes.map((node) => node.name));
  const newest = new Map<string, MceRun>();
  for (const run of [...runs].sort((a, b) => startedAt(b) - startedAt(a))) {
    if (run.kind !== "add_node" || run.mce !== mce || run.server_name === null || newest.has(run.server_name)) continue;
    newest.set(run.server_name, run);
  }
  return [...newest.values()].filter((run) => shownRun(run, now) && (runTone(run.status) === "running" || !joined.has(run.server_name!)));
}

/** `6, all ready`, `5 of 6 ready`; the number alone when no state is known. */
export function nodesSummary({ source, nodes }: Pick<OwnNodes, "source" | "nodes">): string {
  if (source !== "hub") return String(nodes.length);
  const ready = nodes.filter((node) => node.state !== "not-ready").length;
  if (nodes.length === 0) return "0";
  return ready === nodes.length ? `${nodes.length}, all ready` : `${ready} of ${nodes.length} ready`;
}
