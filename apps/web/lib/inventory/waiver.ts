/**
 * A pool's free servers, ready or needing a fix, and installing one that
 * needs a fix (ADR-0057's 3.38.0 and 2026-12-05 amendments). The platform's
 * add-server-to-mce takes a server below HEALTHY when the request's
 * `max_health` accepts its tier; no tier passes a network that is not
 * HEALTHY, a BMC server-scan cannot reach, or a safety refusal. The dialog
 * sends it only for named servers, once the person confirms, at the worst
 * tier among them; these are its pure parts. The numbers, each server's
 * group and the tier it asks are day1's: nothing is recounted here.
 */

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
    hint: "server-scan does not call these healthy, or cannot reach their BMC: a pool draw never picks them. An admin may install one in WARNING, MAJOR or CRITICAL health by name, accepting its tier, after confirming. One whose BMC is unreachable or whose health is unknown waits for its fix: no tier takes it.",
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

/** Whether a named install may pick it: offered, and a tier takes it (day1's `max_health`). */
export function pickable(candidate: Candidate): boolean {
  return candidate.offered && candidate.max_health !== null;
}

/** The `max_health` a named install of these servers asks: the worst of their tiers, `HEALTHY` for none. */
export function worstTier(servers: readonly Candidate[]): MaxHealth {
  const rank = Math.max(0, ...servers.map((s) => (s.max_health === null ? 0 : HEALTH_TIERS.indexOf(s.max_health))));
  return HEALTH_TIERS[rank];
}

/** The body with `max_health`. Only a named install carries it, and only below HEALTHY: anything else is sent as it is. */
export function withMaxHealth(body: AddServersRequest, tier: MaxHealth): AddServersRequest {
  return "server_names" in body && tier !== "HEALTHY" ? { server_names: body.server_names, max_health: tier } : body;
}

/** What `max_health` never passes, at any tier: the workflow's own checks and its safety refusals. */
export const STILL_REFUSED =
  "a network that is not HEALTHY (fewer than two link-up NICs), a BMC server-scan cannot reach, a server server-scan's live recheck rejects, a server a cluster claims, contested, in maintenance or locked by another run, and an InfraEnv the MCE lacks";

/** `2 available + 1 ready + 1 needs a fix`: the sum behind a total. */
export function totalSum({ available, ready, needs_fix }: Pick<PoolCount, "available" | "ready" | "needs_fix">): string {
  const fix = needs_fix ?? 0;
  return `${available} available + ${ready ?? 0} ready + ${fix} ${fix === 1 ? "needs" : "need"} a fix`;
}
