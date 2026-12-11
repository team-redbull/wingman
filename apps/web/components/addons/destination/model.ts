/** The pure logic of a destination's charts page. */

import { candidatesOf, isDestinationId, problemOf } from "@/lib/day2";
import type { Destination } from "@/types/day2";

/** Don't retry what the service refused (404 unknown, 422 ambiguous); retry the rest once. */
export function retryUnlessRefused(failures: number, error: unknown): boolean {
  const { status } = problemOf(error);
  return failures < 1 && !(status !== undefined && status < 500);
}

export function groupByTeam<T extends { team: string }>(items: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.team, [...(groups.get(item.team) ?? []), item]);
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * Where a destination's charts page leads back to: a hosted cluster to the
 * clusters, any other kind (the hub, an MCE, a UPI cluster) to the add-ons.
 * Before the page has read it, the kind comes from the id; a bare name is a
 * hosted cluster's, as the day1 pages link by name.
 */
export function homeOf(kind: string | undefined, key: string): { href: string; label: string } {
  const known = kind ?? (key === "hub" ? "hub" : isDestinationId(key) ? key.split(":")[0] : "hosted");
  return known === "hosted" ? { href: "/clusters", label: "Back to clusters" } : { href: "/addons", label: "Back to add-ons" };
}

/**
 * The destinations a refused bare name could mean: the ids its 422 lists, or
 * else those the destination list has by that name (on `mce`, when given).
 */
export function candidatesFor(error: unknown, all: Destination[] | undefined, key: string, mce: string | undefined): string[] {
  const listed = candidatesOf(problemOf(error));
  if (listed.length > 0) return listed;
  return (all ?? []).filter((d) => d.name === key && (!mce || d.mce === mce)).map((d) => d.id);
}
