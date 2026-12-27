/**
 * How an add-server run reads on the page (ADR-0057). Who started a pool draw
 * cannot be told (the orchestrator records no `requested_by`), so it is never
 * guessed; phases are the workflow's own words, only made readable. A run
 * that adds a node to an MCE itself (ADR-0082) is listed among them.
 */

import type { InventoryRun, MceRun, RunOrigin } from "@/types";

/** A run as the page lists it. */
export interface ListedRun extends InventoryRun {
  /** Its server becomes a node of the MCE itself, in no pool (ADR-0082). */
  node: boolean;
  /** Who asked, when the run records it: a node's run does. */
  requested_by: string | null;
}

/** The two workflows' runs as one list; a create is Customer MCEs' (ADR-0082), so it is left out. */
export function listedRuns(agents: readonly InventoryRun[], mceRuns: readonly MceRun[]): ListedRun[] {
  const nodes = mceRuns.filter((run) => run.kind === "add_node");
  return [
    ...agents.map((run) => ({ ...run, node: false, requested_by: null })),
    ...nodes.map(({ workflow_id, status, started_at, closed_at, mce, server_name, phase, error, requested_by }) => ({
      workflow_id, status, started_at, closed_at, mce, server_name, phase, error, requested_by,
      node: true, infra_env: null, slot: null, origin: null, health_checks_waived: [],
    })),
  ];
}

/** Who asked for a run: the name a node's run records, else what its origin tells. */
export function whoLabel(run: ListedRun): string {
  return run.node ? (run.requested_by ?? "Unknown") : originLabel(run.origin);
}

/** The tooltip that says why Who reads as it does. */
export function whoHint(run: ListedRun): string {
  if (!run.node) return originHint(run.origin);
  return run.requested_by ? "Who asked for it, as the run records." : "The run does not record who asked.";
}

export type RunTone = "running" | "completed" | "failed" | "other";

/** Who may have started a run, in a word or two. */
export function originLabel(origin: RunOrigin | null): string {
  if (origin === "named") return "Person";
  if (origin === "pool") return "herzi or a person";
  return "Unknown";
}

/** The tooltip that says why the origin reads as it does. */
function originHint(origin: RunOrigin | null): string {
  if (origin === "named") return "A named install: herzi never names a server.";
  if (origin === "pool") return "A pool draw: herzi and people start the same request, and the orchestrator records no author.";
  return "The run's id is not one of add-server-to-mce's shapes.";
}

/** The run's slot (a pool draw) or server (a named install, or the one a draw took). */
export function runSubject(run: InventoryRun): string {
  if (run.server_name) return run.server_name;
  if (run.slot !== null) return `slot ${run.slot}`;
  return "—";
}

/** `just now`, `12 s ago`, `3 min ago`, `2 h ago`, `3 d ago`: how long since `then` (ms epoch), at `now`. */
export function startedAgo(then: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/** `waiting-for-agent` → `waiting for agent`; the word stays the workflow's. `null` when it adds nothing. */
export function readablePhase(phase: string | null, status = ""): string | null {
  if (!phase || phase.toLowerCase() === status.toLowerCase()) return null;
  return phase.replace(/[-_]+/g, " ").trim();
}

/** The status's colour family; anything new is `other`. */
export function runTone(status: string): RunTone {
  const lowered = status.toLowerCase();
  if (lowered === "running" || lowered === "continued_as_new") return "running";
  if (lowered === "completed") return "completed";
  if (["failed", "terminated", "timed_out", "canceled", "cancelled"].includes(lowered)) return "failed";
  return "other";
}

/** How many runs are still going: the page says so beside its heading. */
export const runningCount = (runs: readonly InventoryRun[]): number =>
  runs.filter((run) => runTone(run.status) === "running").length;

/** How long a run that has ended stays under Now after it started: an hour. */
export const RECENT_MS = 60 * 60_000;

/** How many older runs History shows at first, and adds at a time. */
export const HISTORY_STEP = 10;

/** When the run started (ms epoch), or `null` when that is unknown. */
function startedAt(run: InventoryRun): number | null {
  const at = run.started_at ? Date.parse(run.started_at) : Number.NaN;
  return Number.isNaN(at) ? null : at;
}

/** Newest start first; a run with no start after every run with one. */
function newestFirst(a: InventoryRun, b: InventoryRun): number {
  const [x, y] = [startedAt(a) ?? -Infinity, startedAt(b) ?? -Infinity];
  return x === y ? 0 : x > y ? -1 : 1;
}

/**
 * The runs split at `now` (ms epoch), each part newest first: `now` holds the
 * runs still going and those started in the last hour (a start a little
 * ahead of this clock counts too), `history` every other run, a run with no
 * start among them. Called with the page's ticking clock, a run moves from
 * one to the other on its own.
 */
export function splitRuns<T extends InventoryRun>(runs: readonly T[], now: number): { now: T[]; history: T[] } {
  const recent = (run: T) => {
    if (runTone(run.status) === "running") return true;
    const at = startedAt(run);
    return at !== null && now - at < RECENT_MS;
  };
  const sorted = [...runs].sort(newestFirst);
  return { now: sorted.filter(recent), history: sorted.filter((run) => !recent(run)) };
}

/** How many more older runs `Show more` adds, `shown` of `total` in view: up to HISTORY_STEP, 0 once all are. */
export const moreRuns = (total: number, shown: number): number =>
  Math.max(0, Math.min(HISTORY_STEP, total - shown));
