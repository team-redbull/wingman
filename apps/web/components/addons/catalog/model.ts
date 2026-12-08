/**
 * The add-on catalog (components/addons/catalog/): its pure logic. The page
 * (addons-catalog.tsx) holds the list, use-addons-catalog.ts its reads,
 * search and sort.
 */

import { plural } from "@/lib/utils";
import { leaves } from "@/lib/values";
import type { AuthoringChange, CatalogEntry, FleetDefault, Team } from "@/types/day2";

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

/** The sort buttons, in order. */
export const SORTS: [Sort, string][] = [
  ["name-asc", "A→Z"],
  ["name-desc", "Z→A"],
  ["team-asc", "Team"],
];

const byName = (a: CatalogEntry, b: CatalogEntry) => a.name.localeCompare(b.name);
const COMPARE: Record<Sort, (a: CatalogEntry, b: CatalogEntry) => number> = {
  "name-asc": byName,
  "name-desc": (a, b) => byName(b, a),
  "team-asc": (a, b) => a.team.localeCompare(b.team) || byName(a, b),
};

/** The search as the catalog matches it: trimmed, any case; "" matches everything. */
export function needleOf(search: string): string {
  return search.trim().toLowerCase();
}

/** Does `needle` (from needleOf) occur in any of the names? */
function matches(needle: string, ...names: string[]): boolean {
  return !needle || names.some((name) => name.toLowerCase().includes(needle));
}

/** The charts shown, in order: one team's when `only` names it, matching the search by chart or team. */
export function visibleEntries(entries: CatalogEntry[], only: string | null, needle: string, sort: Sort): CatalogEntry[] {
  return entries
    .filter((e) => (!only || e.team === only) && matches(needle, e.name, e.team))
    .sort(COMPARE[sort]);
}

/**
 * The visible charts by team. Without a search every team is listed, with
 * or without charts (one team's only when `only` names it); with one, only
 * the teams with a chart that matches.
 */
export function byTeam(visible: CatalogEntry[], teams: Team[] | undefined, only: string | null, needle: string): Map<string, CatalogEntry[]> {
  const groups = new Map<string, CatalogEntry[]>();
  for (const entry of visible) groups.set(entry.team, [...(groups.get(entry.team) ?? []), entry]);
  if (!needle) {
    for (const team of teams ?? []) if (!groups.has(team.name) && (!only || team.name === only)) groups.set(team.name, []);
  }
  return groups;
}

/** A team's fleet defaults that match the search, by chart or by the team's name. */
export function teamFleetDefaults(fleet: FleetDefault[] | undefined, team: string, needle: string): FleetDefault[] {
  return (fleet ?? []).filter((fd) => fd.team === team && matches(needle, fd.chart, team));
}

/** "12 charts across 3 teams · 2 with warnings". */
export function catalogSummary(entries: CatalogEntry[]): string {
  const teams = new Set(entries.map((e) => e.team)).size;
  const warned = entries.filter((e) => e.warnings.length > 0).length;
  return `${plural(entries.length, "chart")} across ${plural(teams, "team")}${warned ? ` · ${warned} with warnings` : ""}`;
}

/** A card's counts: "3 versions · 2 Sig values". */
export function cardCounts(entry: CatalogEntry): string {
  return `${plural(entry.available_versions.length, "version")} · ${plural(leaves(entry.default_values).length, "Sig value")}`;
}

/** A repourl without its scheme, as a card shows it. */
export function shortRepoUrl(repourl: string): string {
  return repourl.replace(/^https?:\/\//, "");
}
