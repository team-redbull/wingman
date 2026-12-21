/**
 * A flavor's page (components/specs/detail/): its pure logic. The page
 * (flavor-detail.tsx) holds the tabs, use-flavor-detail.ts their reads and
 * the delete.
 */

import type { UseQueryResult } from "@tanstack/react-query";
import { isApiError } from "@/lib/api-client";
import { DISPLAY_ORDER, flavorDisplayState, type FlavorDisplayState } from "@/lib/flavor-state";
import { rolloutSummary } from "@/lib/rollout";
import { plural } from "@/lib/utils";
import type { RolloutStatus, SpecCommit, SpecDrift } from "@/types";

export type FlavorTab = "overview" | "clusters" | "drift" | "history";

/** What a tab shows of one of the page's reads. */
export type Read<T> = Pick<UseQueryResult<T>, "data" | "isLoading" | "error">;

/** A 409 REVISION_CONFLICT: the flavor's file moved since this page read it. */
export const STALE_SPEC =
  "The flavor changed since you opened it, so the delete was refused and nothing was changed. Reload to see the current flavor, then delete it again if you still want to.";

/** A flavor file that does not parse answers 422 with every problem; it can still be deleted. */
export function doesNotLoad(error: unknown): boolean {
  return isApiError(error, "VALIDATION_ERROR");
}

/** The heading over a failed read of the flavor; the problem's own words when there is none. */
export function specProblemTitle(error: unknown): string | undefined {
  if (doesNotLoad(error)) return "This flavor's file does not load. Fix it in GitLab, or delete the flavor.";
  if (isApiError(error, "NOT_FOUND")) return "No flavor by this name.";
  return undefined;
}

/**
 * The tabs, the Clusters one with its count once the clusters are read.
 * Another network's copy has no history (ADR-0081): `history` false leaves it out.
 */
export function flavorTabs(clusterCount: number | undefined, history = true): { id: FlavorTab; label: string }[] {
  const tabs: { id: FlavorTab; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "clusters", label: clusterCount === undefined ? "Clusters" : `Clusters (${clusterCount})` },
    { id: "drift", label: "Drift" },
  ];
  return history ? [...tabs, { id: "history", label: "History" }] : tabs;
}

/** "1 cluster follows", "3 clusters follow". */
export function followText(followers: number): string {
  return plural(followers, "cluster follows", "clusters follow");
}

/**
 * Why Delete is off, or `null`. A flavor in use is not deleted: its clusters
 * would follow a flavor that is gone. When the check fails, Delete stays on
 * and its review says the check could not be made.
 */
export function deleteBlockedReason(clustersLoading: boolean, followers: number): string | null {
  if (clustersLoading) return "Checking which clusters follow this flavor…";
  if (followers === 0) return null;
  return (
    `${followText(followers)} this flavor, so it can't be deleted. ` +
    "Move them to another flavor (Add existing clusters on that flavor's page) or delete them first."
  );
}

/** The overview's rollout line: what is still open for the newest version, or `null` when no cluster follows it. */
export function rolloutLine(rollout: RolloutStatus | undefined): string | null {
  if (!rollout?.version || rollout.clusters.length === 0) return null;
  return rolloutSummary(rollout) || `every cluster is on v${rollout.version}`;
}

/** The drift tab's summary: how many rows show each state, and which notes apply. */
export interface DriftSummary {
  /** By what each row shows, in display order, the states no row shows left out (ADR-0044). */
  counts: { state: FlavorDisplayState; count: number }[];
  allInSync: boolean;
  /** A value the cluster's version locks differs, or an add-on it lists is missing. */
  anyDrifted: boolean;
  /** A cluster in sync with its version that a newer version updates. */
  anyUpdate: boolean;
}

export function driftSummary(rows: SpecDrift[]): DriftSummary {
  const states = rows.map(flavorDisplayState);
  return {
    counts: DISPLAY_ORDER
      .map((state) => ({ state, count: states.filter((s) => s === state).length }))
      .filter((c) => c.count > 0),
    allInSync: rows.length > 0 && states.every((s) => s === "in_sync"),
    anyDrifted: rows.some((r) => r.state === "drifted"),
    anyUpdate: rows.some((r) => r.state === "in_sync" && !!r.update),
  };
}

/** The drift rows, what needs a person first, then by cluster name. */
export function sortedDrift(rows: SpecDrift[]): SpecDrift[] {
  const rank = (r: SpecDrift) => DISPLAY_ORDER.indexOf(flavorDisplayState(r));
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.cluster.localeCompare(b.cluster));
}

/** The file viewer's heading: the flavor at the picked commit, by its short sha. */
export function fileHeading(selectedSha: string | null, history: SpecCommit[] | undefined): string {
  if (!selectedSha) return "Flavor file";
  const short = history?.find((c) => c.sha === selectedSha)?.short_sha ?? selectedSha.slice(0, 8);
  return `Flavor at ${short}`;
}
