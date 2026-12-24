/**
 * Finding an InfraEnv by name on Inventory Management: in the InfraEnv
 * picker and the pools' search. Every word typed is in the name, in any
 * order or case (`r650 az1` finds `r650-mtl-az1`), as Wingman's dropdowns
 * search. A name the shown MCE lacks is looked for on the others, so a search
 * never dead-ends on an InfraEnv the page knows.
 */
import type { MceInventory } from "@/types";

/** How many other MCEs' InfraEnvs a search offers at most. */
export const ELSEWHERE_SHOWN = 6;

/** The words of a search, lower case. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Whether every word of `query` is in `name`; an empty search matches. */
export function infraEnvMatches(name: string, query: string): boolean {
  const text = name.toLowerCase();
  return searchWords(query).every((word) => text.includes(word));
}

/** An InfraEnv a search found on an MCE other than the one shown. */
export interface FoundElsewhere {
  mce: string;
  infraEnv: string;
}

const natural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/**
 * The InfraEnvs a search finds on the other MCEs' pools, by name then MCE,
 * at most `limit`; none for an empty search.
 */
export function foundElsewhere(
  mces: readonly MceInventory[],
  shown: string,
  query: string,
  limit: number = ELSEWHERE_SHOWN
): FoundElsewhere[] {
  if (searchWords(query).length === 0) return [];
  const found: FoundElsewhere[] = [];
  for (const mce of mces) {
    if (mce.mce === shown) continue;
    for (const pool of mce.pools) {
      if (pool.infra_env !== null && infraEnvMatches(pool.infra_env, query)) found.push({ mce: mce.mce, infraEnv: pool.infra_env });
    }
  }
  return found.sort((a, b) => natural(a.infraEnv, b.infraEnv) || natural(a.mce, b.mce)).slice(0, limit);
}
