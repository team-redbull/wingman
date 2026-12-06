/**
 * The add-on catalog (components/addons/catalog/): its pure logic.
 */

import type { AuthoringChange, CatalogEntry } from "@/types/day2";

/** `HEAD` is the chart repo's default branch, listed first in `available_versions`. */
export function revisionLabel(entry: CatalogEntry): string {
  const head = entry.available_versions[0];
  return entry.current_version === "HEAD" && head ? `HEAD (${head})` : entry.current_version;
}

/** Write actions on a team's add-ons: admins only, disabled with the reason while the team is read-only (ADR-0043). */
export interface TeamWrites {
  isAdmin: boolean;
  readOnlyReason: string | null;
  onOpened: (change: AuthoringChange) => void;
}

export type Sort = "name-asc" | "name-desc" | "team-asc";
