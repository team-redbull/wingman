/**
 * A flavor's nodepool names (ADR-0075): each nodepool is a logical nodepool
 * with a name, required and unique in the flavor. Its NodePools on every
 * cluster are `<InfraEnv>-<name>` (`c200-mtl-az1-primary`), whatever node
 * types the cluster picks; the name is the flavor's, never changed at create.
 * The name is the template input `name_suffix` (ADR-0071's suffix); day1
 * checks it again at save.
 */

import { SUFFIX_INPUT, suffixProblem } from "@/lib/nodepool-names";
import { nodepoolCount, nodepoolPath, nodepoolValues, type FlavorDraft, type Issue } from "./model";

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A nodepool's name as the draft holds it; `""` when it has none yet. */
export const poolName = (draft: FlavorDraft, index: number): string => text(nodepoolValues(draft, index)[SUFFIX_INPUT]);

/** Why nodepool `index`'s name cannot be saved; `null` when it can. */
export function poolNameProblem(draft: FlavorDraft, index: number): string | null {
  const name = poolName(draft, index);
  if (!name) return "Give the nodepool a name, like primary: its NodePools are <node type>-<zone>-<name>";
  const own = suffixProblem(name);
  if (own) return own;
  const first = Array.from({ length: index }, (_, i) => poolName(draft, i)).indexOf(name);
  return first >= 0 ? `Nodepool ${first + 1} is named ${name} already: each nodepool has its own name` : null;
}

/** Every nodepool name the draft lacks or repeats, at its field. */
export function nameIssues(draft: FlavorDraft): Issue[] {
  return Array.from({ length: nodepoolCount(draft) }, (_, i) => ({ i, problem: poolNameProblem(draft, i) }))
    .filter((found): found is { i: number; problem: string } => found.problem !== null)
    .map(({ i, problem }) => ({ path: nodepoolPath(i, SUFFIX_INPUT), message: problem }));
}
