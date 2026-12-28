/**
 * A new Customer MCE's name, its optional values, and the creates Customer
 * MCEs shows (ADR-0082). Pure: the name is worked out from the MCE list and
 * the runs the page already holds, and the platform's workflow builds it.
 */

import { runTone, startedAgo } from "@/lib/inventory/runs";
import { humanize } from "@/lib/nodes";
import { parseValuesYaml } from "@/lib/values";
import { isSeed } from "@/lib/workspaces";
import type { Mce, MceRun } from "@/types";

/** The naming convention's lifecycles (`ocp4-<lifecycle>-mce-<site>-<id>`). */
export const LIFECYCLES = ["prod", "prep", "test", "dev"] as const;
export type Lifecycle = (typeof LIFECYCLES)[number];

/** The longest cluster name create-upi-cluster takes. */
const MAX_NAME = 27;

/** The longest `values.yaml` it takes, in bytes. */
const MAX_VALUES = 64 * 1024;

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** The sites to offer: day1's, and any that already has an MCE or a seed, by name. */
export function siteChoices(sites: readonly string[], mces: readonly Mce[]): string[] {
  return [...new Set([...sites, ...mces.map((mce) => mce.site)])].sort(byName);
}

/** The MCE names a running create holds: its day1 folder comes only with the merge. */
export function namesBeingCreated(runs: readonly MceRun[]): string[] {
  return runs.filter((run) => run.kind === "create" && run.mce && runTone(run.status) === "running").map((run) => run.mce as string);
}

/** The `<id>` letters taken at a site: its Customer MCEs' (day1's `letter`, or the name's last segment) and those being created. */
function lettersInUse(mces: readonly Mce[], site: string, creating: readonly string[]): Set<string> {
  const used = new Set<string>();
  for (const mce of mces) {
    if (isSeed(mce) || mce.site !== site) continue;
    const letter = mce.letter ?? /-([a-z])$/.exec(mce.name)?.[1];
    if (letter) used.add(letter);
  }
  for (const name of creating) {
    const letter = name.includes(`-mce-${site}-`) ? name.split(`-mce-${site}-`)[1] : "";
    if (/^[a-z]$/.test(letter)) used.add(letter);
  }
  return used;
}

/** The new MCE's name, `ocp4-<lifecycle>-mce-<site>-<id>` with the next free `<id>`; `null` once the site's 26 letters are taken. */
export function newMceName(mces: readonly Mce[], site: string, lifecycle: Lifecycle, creating: readonly string[] = []): string | null {
  const used = lettersInUse(mces, site, creating);
  const letter = [...LETTERS].find((l) => !used.has(l));
  return letter ? `ocp4-${lifecycle}-mce-${site}-${letter}` : null;
}

/** Why the name cannot be created, or `null`: the workflow refuses one longer than `MAX_NAME`. */
export function nameProblem(name: string): string | null {
  return name.length > MAX_NAME ? `${name.length} characters; the workflow takes at most ${MAX_NAME}, so this site's name is too long.` : null;
}

/** Why the typed `values.yaml` cannot be sent, or `null` when it can, or is empty. */
export function mceValuesProblem(text: string): string | null {
  const size = new TextEncoder().encode(text).length;
  if (size > MAX_VALUES) return `${size} bytes; the workflow takes at most ${MAX_VALUES}.`;
  const parsed = parseValuesYaml(text);
  return parsed.ok ? null : parsed.error;
}

// ── The creates, above the list ───────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60_000;

const at = (iso: string | null): number => (iso ? Date.parse(iso) : Number.NaN);

/**
 * The creates to show at `now`: those running, and those that ended in the
 * last day, newest first; one per MCE, its newest (a create started again
 * replaces the one that failed).
 */
export function shownCreates(runs: readonly MceRun[], now: number): MceRun[] {
  const newest = new Map<string, MceRun>();
  for (const run of [...runs].sort((a, b) => (at(b.started_at) || 0) - (at(a.started_at) || 0))) {
    const key = run.mce ?? run.workflow_id;
    if (run.kind === "create" && !newest.has(key)) newest.set(key, run);
  }
  return [...newest.values()].filter((run) => shownRun(run, now));
}

// ── Either workflow's run ─────────────────────────────────────────────────────

/** Whether a run still shows at `now`: while it runs, and for a day after it ended. */
export function shownRun(run: MceRun, now: number): boolean {
  return runTone(run.status) === "running" || now - at(run.closed_at ?? run.started_at) < DAY_MS;
}

/** Where a run stands, in the workflow's own words: `Installing`, `Failed while installing`; one done, `Created` or `Joined`. */
export function runStep(run: MceRun): string {
  const tone = runTone(run.status);
  if (tone === "completed") return run.kind === "create" ? "Created" : "Joined";
  const phase = run.phase && run.phase.toLowerCase() !== run.status.toLowerCase() ? humanize(run.phase) : null;
  if (tone === "running") return phase ?? "Starting";
  return phase ? `${humanize(run.status)} while ${phase[0].toLowerCase()}${phase.slice(1)}` : humanize(run.status);
}

/** `under a minute`, `42 min`, `1 h 52 min`, `2 d 3 h`. */
export function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return hours % 24 ? `${Math.floor(hours / 24)} d ${hours % 24} h` : `${hours / 24} d`;
}

/** How long a run has gone on, or took and when it ended; `null` when its start is unknown. */
export function runTime(run: MceRun, now: number): string | null {
  const [started, closed] = [at(run.started_at), at(run.closed_at)];
  if (Number.isNaN(started)) return null;
  if (Number.isNaN(closed)) return duration(Math.max(0, now - started));
  return `took ${duration(Math.max(0, closed - started))}, ended ${startedAgo(closed, now)}`;
}
