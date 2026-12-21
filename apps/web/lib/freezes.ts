/**
 * Change freezes (ADR-0079), the web's half of the rule day1 and day2 apply:
 * which freeze covers a write's target, and how a freeze is said in a line.
 * The services refuse a write in scope (`423 CHANGES_FROZEN`) whatever the
 * page shows; the page disables the button so nobody fills a form to be
 * refused.
 */

import { readOnlyHint } from "@/lib/network-paths";
import type { Freeze, FreezeBoard, PolicyDocument } from "@/types";

/**
 * What holds a write's button: an active freeze, or another network shown
 * read-only (ADR-0081), which holds every write the same way, with
 * `read_only_network` set.
 */
export type WriteBlock = Freeze & { read_only_network?: string };

/** The block every write carries while `network`'s imported copy is shown. */
export function readOnlyBlock(network: string): WriteBlock {
  return {
    name: `network:${network}`,
    reason: readOnlyHint(network),
    state: "active",
    starts: null,
    started_at: null,
    until: "",
    whole_platform: true,
    sites: [],
    mces: [],
    opened_by: null,
    approved_at: null,
    last_commit_id: null,
    read_only_network: network,
  };
}

/** What a write reaches: an MCE (and its site), a site, or the platform (`{}`). */
export interface FreezeTarget {
  site?: string | null;
  mce?: string | null;
}

/** A flavor, a policy, a config, a team's catalog: only a whole-platform freeze holds it. */
export const PLATFORM: FreezeTarget = {};

/** Whether `freeze` covers `target`: the whole platform covers all; a scope, its sites and MCEs. */
export function covers(freeze: Freeze, target: FreezeTarget): boolean {
  if (freeze.whole_platform) return true;
  if (target.mce && (freeze.mces ?? []).includes(target.mce)) return true;
  return Boolean(target.site && freeze.sites.includes(target.site));
}

/** The active freeze that refuses a write reaching `target`: the one ending last. */
export function blockingFreeze(board: FreezeBoard | undefined, target: FreezeTarget): Freeze | null {
  const found = (board?.freezes ?? []).filter((f) => f.state === "active" && covers(f, target));
  return found.sort((a, b) => b.until.localeCompare(a.until))[0] ?? null;
}

/** The active freezes, the one ending last first: the bar shows the first. */
export function activeFreezes(board: FreezeBoard | undefined): Freeze[] {
  return (board?.freezes ?? []).filter((f) => f.state === "active").sort((a, b) => b.until.localeCompare(a.until));
}

/** What a changed file reaches, by the platform's folders: day1's and a team's day2 repo alike. */
export function targetOf(path: string): FreezeTarget {
  const parts = path.split("/");
  if (parts.length < 3 || parts[0] !== "sites") return PLATFORM;
  for (const at of [2, 3]) {
    if (parts.length > at + 2 && parts[at] === "mces") return { site: parts[1], mce: parts[at + 1] };
  }
  return { site: parts[1] };
}

/**
 * What a day2 destination's id reaches: `hosted:<site>:<env>:<mce>:<name>`
 * and `mce:<site>:<env>:<mce>` an MCE, `upi:<site>:<env>:<name>` a site.
 */
export function destinationTarget(id: string): FreezeTarget {
  const [kind, site, , mce] = id.split(":");
  if (!site) return PLATFORM;
  return kind === "hosted" || kind === "mce" ? { site, mce } : { site };
}

/** The active freeze covering any file a merge request changes; a freeze's own file is no target. */
export function blockingPaths(board: FreezeBoard | undefined, paths: string[]): Freeze | null {
  const targets = paths.filter((p) => !/^policies\/freeze-[^/]+\.yaml$/.test(p)).map(targetOf);
  const found = targets.map((t) => blockingFreeze(board, t)).filter((f): f is Freeze => f !== null);
  return found.sort((a, b) => b.until.localeCompare(a.until))[0] ?? null;
}

const LOCAL = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** A time in the viewer's own zone: `Thu, Dec 31, 20:00`. */
export function localTime(iso: string, format: Intl.DateTimeFormat = LOCAL): string {
  return format.format(new Date(iso));
}

/** Where it holds, in a few words: `whole platform`, `site2`, `site1 · ocp4-prod-mce-site1-a`. */
export function scopeText(freeze: Freeze): string {
  if (freeze.whole_platform) return "whole platform";
  const names = [...freeze.sites, ...(freeze.mces ?? [])];
  return names.length > 0 ? names.join(" · ") : "some MCEs";
}

/** A write button's hint while a freeze covers it, or another network is shown read-only. */
export function frozenHint(freeze: WriteBlock, format?: Intl.DateTimeFormat): string {
  if (freeze.read_only_network) return readOnlyHint(freeze.read_only_network);
  return `Changes frozen until ${localTime(freeze.until, format)} · ${freeze.reason}`;
}

/** A new freeze's name: `freeze-20261219-1000`, its UTC minute, unique enough for one button. */
export function freezeName(now: Date): string {
  const iso = now.toISOString();
  return `freeze-${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 16).replace(":", "")}`;
}

/** What the Freeze changes dialog sends. */
export interface FreezeDraft {
  reason: string;
  /** `datetime-local` values: the viewer's own zone. */
  until: string;
  /** `null`: now, from when its merge request merges. */
  from: string | null;
  sites: string[];
  mces: string[];
}

/** A `datetime-local` value (the viewer's zone) as UTC ISO, seconds dropped; `null` if empty or invalid. */
export function toUtc(local: string): string | null {
  if (!local) return null;
  const at = new Date(local);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** A `Date` as a `datetime-local` value in the viewer's zone. */
export function toLocalInput(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** What is wrong with a draft at `now`, one line each; none means it may be sent. */
export function draftProblems(draft: FreezeDraft, now: Date): string[] {
  const problems: string[] = [];
  if (!draft.reason.trim()) problems.push("Say why");
  const until = toUtc(draft.until);
  const from = draft.from === null ? null : toUtc(draft.from);
  if (!until) problems.push("Pick when it ends");
  else if (new Date(until) <= now) problems.push("It must end in the future");
  if (draft.from !== null && !from) problems.push("Pick when it starts");
  if (until && from && new Date(until) <= new Date(from)) problems.push("It must end after it starts");
  return problems;
}

/** The policy file the dialog's merge request writes. */
export function freezeDocument(draft: FreezeDraft, now: Date): PolicyDocument {
  const from = draft.from === null ? null : toUtc(draft.from);
  const scoped = draft.sites.length > 0 || draft.mces.length > 0;
  return {
    apiVersion: "wingman.io/v1",
    kind: "Policy",
    metadata: { name: freezeName(now) },
    spec: {
      freeze: {
        reason: draft.reason.trim(),
        ...(from ? { from } : {}),
        until: toUtc(draft.until) ?? "",
        ...(scoped ? { scope: { sites: draft.sites, mces: draft.mces } } : {}),
      },
    },
  };
}
