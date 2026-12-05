/**
 * A pool's free servers, ready or needing a fix, and installing below HEALTHY
 * (ADR-0057's 3.38.0 and 2026-12-05 amendments). The platform's
 * add-server-to-mce takes a server below HEALTHY when the request's
 * `max_health` accepts its tier; no tier passes a network that is not
 * HEALTHY, a BMC server-scan cannot reach, or a safety refusal. The person
 * chooses the level in the dialog's Max health, for a pool draw or the
 * servers that may be checked, and confirms it before it is sent; these are
 * its pure parts. The numbers, each server's group and its tier are day1's:
 * nothing is recounted here.
 */

import type { AddMode } from "./start";
import { HEALTH_TIERS, type AddServersRequest, type Candidate, type MaxHealth, type PoolCount } from "@/types/inventory";

export type CandidateGroup = "ready" | "needs-fix" | "not-offered";

/** A group's heading and what it means. */
export interface GroupInfo {
  group: CandidateGroup;
  label: string;
  hint: string;
}

/** Each group, in the order they are listed. */
export const CANDIDATE_GROUPS: readonly GroupInfo[] = [
  {
    group: "ready",
    label: "Ready",
    hint: "Healthy and reachable in server-scan, unlocked, out of maintenance: a pool draw could pick these today. The workflow still checks each one itself (its NICs' links, a live recheck), so a run may still refuse one.",
  },
  {
    group: "needs-fix",
    label: "Needs fix",
    hint: "server-scan does not call these healthy, or cannot reach their BMC: a pool draw at HEALTHY never picks them. With Max health at its tier (WARNING, MAJOR or CRITICAL), an admin may check one by name, or let the pool take it, after confirming. One whose BMC is unreachable or whose health is unknown waits for its fix: no tier takes it.",
  },
  {
    group: "not-offered",
    label: "Not offered",
    hint: "Locked, in maintenance or contested: the workflow refuses these whatever is asked, so they cannot be picked.",
  },
];

/** A server's group: not offered, ready, or needing a fix. */
export function candidateGroup(candidate: Candidate): CandidateGroup {
  if (!candidate.offered) return "not-offered";
  return candidate.ready ? "ready" : "needs-fix";
}

/** The candidates by group, in `CANDIDATE_GROUPS`' order, leaving out the empty groups; day1's order within each. */
export function groupCandidates(candidates: readonly Candidate[]): { group: GroupInfo; candidates: Candidate[] }[] {
  return CANDIDATE_GROUPS.map((group) => ({ group, candidates: candidates.filter((c) => candidateGroup(c) === group.group) })).filter(
    (found) => found.candidates.length > 0
  );
}

/** The chosen servers that need a fix, in the order chosen; a name the list lacks is left out. */
export function needsFixChosen(names: readonly string[], candidates: readonly Candidate[] | undefined): Candidate[] {
  const byName = new Map((candidates ?? []).map((c) => [c.name, c]));
  return names.flatMap((name) => {
    const found = byName.get(name);
    return found && candidateGroup(found) === "needs-fix" ? [found] : [];
  });
}

/** Whether some tier takes it: offered, and day1 gives it a `max_health` (not a BMC unreachable, a health unknown). */
export function installable(candidate: Candidate): boolean {
  return candidate.offered && candidate.max_health !== null;
}

/** Whether `maxHealth` accepts a server of `tier`: its own and every better one. */
function accepts(maxHealth: MaxHealth, tier: MaxHealth): boolean {
  return HEALTH_TIERS.indexOf(tier) <= HEALTH_TIERS.indexOf(maxHealth);
}

/** Whether it may be checked at the Max health chosen: installable, and its tier within it. */
export function pickable(candidate: Candidate, maxHealth: MaxHealth): boolean {
  return installable(candidate) && candidate.max_health !== null && accepts(maxHealth, candidate.max_health);
}

/**
 * Whether Choose servers lists it at `maxHealth`: a server not offered is
 * listed with why (a lock, not its health); one that is, only when some level
 * installs it and `maxHealth` accepts that level.
 */
export function listedAt(candidate: Candidate, maxHealth: MaxHealth): boolean {
  return !candidate.offered || pickable(candidate, maxHealth);
}

/** What Max health keeps off the list: servers worse than it, and those no level installs (their fix first). */
export function hiddenAt(candidates: readonly Candidate[], maxHealth: MaxHealth): { worse: number; fixFirst: number } {
  const offered = candidates.filter((c) => c.offered && !pickable(c, maxHealth));
  const fixFirst = offered.filter((c) => c.max_health === null).length;
  return { worse: offered.length - fixFirst, fixFirst };
}

/** The chosen names a new Max health still takes, in order; a name the list lacks is kept (day1 judges it). */
export function keptAt(names: readonly string[], candidates: readonly Candidate[] | undefined, maxHealth: MaxHealth): string[] {
  const byName = new Map((candidates ?? []).map((c) => [c.name, c]));
  return names.filter((name) => {
    const found = byName.get(name);
    return found === undefined || pickable(found, maxHealth);
  });
}

/** The body with `max_health`, for a pool draw or named servers alike; at HEALTHY (the default) it is sent as it is. */
export function withMaxHealth(body: AddServersRequest, tier: MaxHealth): AddServersRequest {
  return tier === "HEALTHY" ? body : { ...body, max_health: tier };
}

/** Max health's levels, each with what it accepts. */
export const MAX_HEALTH_CHOICES: readonly { tier: MaxHealth; note: string }[] = [
  { tier: "HEALTHY", note: "Healthy servers only (the default)." },
  { tier: "WARNING", note: "HEALTHY first, else WARNING." },
  { tier: "MAJOR", note: "HEALTHY first, else WARNING, else MAJOR." },
  { tier: "CRITICAL", note: "Any tier, the best first." },
];

/** The tiers `maxHealth` accepts, best first: `HEALTHY, else WARNING, else MAJOR`. */
export const bestFirst = (maxHealth: MaxHealth): string => HEALTH_TIERS.slice(0, HEALTH_TIERS.indexOf(maxHealth) + 1).join(", else ");

/** What the chosen Max health does on the tab shown. */
export function maxHealthNote(maxHealth: MaxHealth, mode: AddMode): string {
  if (maxHealth === "HEALTHY") {
    return mode === "count" ? "Each run takes a HEALTHY server only." : "Only ready servers are listed: raise it to list those that need a fix.";
  }
  const always = "At every level the network must be HEALTHY and the BMC reachable.";
  return mode === "count"
    ? `Each run takes the best server it finds: ${bestFirst(maxHealth)}. ${always}`
    : `Servers down to ${maxHealth} are listed. ${always}`;
}

/** What `max_health` never passes, at any tier: the workflow's own checks and its safety refusals. */
export const STILL_REFUSED =
  "a network that is not HEALTHY (fewer than two link-up NICs), a BMC server-scan cannot reach, a server server-scan's live recheck rejects, a server a cluster claims, contested, in maintenance or locked by another run, and an InfraEnv the MCE lacks";

/** `2 available + 1 ready + 1 needs a fix`: the sum behind a total. */
export function totalSum({ available, ready, needs_fix }: Pick<PoolCount, "available" | "ready" | "needs_fix">): string {
  const fix = needs_fix ?? 0;
  return `${available} available + ${ready ?? 0} ready + ${fix} ${fix === 1 ? "needs" : "need"} a fix`;
}
