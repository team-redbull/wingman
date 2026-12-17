/** The pure logic of a destination's charts page. */

import { candidatesOf, isDestinationId, problemOf } from "@/lib/day2";
import type { FlavorAddons } from "@/types";
import type { Destination, InstalledChart } from "@/types/day2";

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

/**
 * Why a chart may not be removed from its cluster: the cluster's flavor lists
 * it (ADR-0075, point 9), matched by `team/name` as drift matches them; or the
 * flavor is named but day1 cannot read what it lists, which day2 refuses too.
 * `null` when it may go, as far as day1's answer says: day2 asks day1 again
 * when the removal is sent, and is the guard. A fleet default is never removed
 * per cluster anyway (its own note).
 */
export function flavorRemoveBlock(
  flavor: FlavorAddons | undefined,
  chart: Pick<InstalledChart, "team" | "name" | "source">,
): string | null {
  if (!flavor?.flavor || chart.source === "fleet-default") return null;
  const label = flavor.version ? `${flavor.flavor} v${flavor.version}` : flavor.flavor;
  const addon = `${chart.team}/${chart.name}`;
  if (flavor.addons === null)
    return `Wingman cannot check whether this cluster's flavor ${label} lists ${addon}, so it is not removed: ${flavor.error ?? "day1 cannot read it"}`;
  if (!flavor.addons.some((a) => a.team === chart.team && a.name === chart.name)) return null;
  return `${addon} comes from this cluster's flavor ${label}, so it stays on the cluster: remove it from the flavor instead. Its values here are yours to change.`;
}
