/** The pure logic of a destination's charts page. */

import { isDestinationId, problemOf } from "@/lib/day2";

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
