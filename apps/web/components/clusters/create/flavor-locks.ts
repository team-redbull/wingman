/**
 * A flavor's locks (flavors v2 §5, §6 and §9; ADR-0029, ADR-0061): the values
 * day1 enforces, the configs rule and the tuning rule, and the badge under
 * each rule-locked field.
 */

import { NETWORK_CONFIG } from "@/lib/machine-configs";
import { SUFFIX_INPUT } from "@/lib/nodepool-names";
import { TUNING_RULE, tuningPath, tuningRuleNames } from "@/lib/tuning-profiles";
import type { ConfigEntry, SpecEntry } from "@/types";
import { CONFIGS, NODEPOOLS, isConfigsPath, isMap, lookup, nodepoolConfigsPath } from "./form-paths";

/** The one rule path (§9): every nodepool's configs. */
const CONFIGS_RULE = "nodepools[*].configs";

/**
 * What day1 enforces of a flavor's locks (§6). A lock on a nodepool's replicas is
 * never one since 3.75.0: a flavor sets no replicas, and an old one's are only
 * where each zone starts (ADR-0040's 2026-12-03 amendment).
 */
const LOCKABLE = [
  /^owner_(merkaz|anaf|mador)$/,
  /^platform$/,
  /^(image_content_sources|disable_idms_merge)$/,
  /^nodepools\[(0|[1-9][0-9]{0,2})\]\.(configs|node_labels|scale_down_policy)$/,
];

export interface FlavorLocks {
  /** Each positional lock day1 enforces, with the flavor's value (sent as it is), and each nodepool's name (ADR-0075). */
  values: ReadonlyMap<string, unknown>;
  /** The configs rule's entries (`{name}` each; `nm-conf` is each nodepool's own); `null` without a rule day1 enforces. */
  rule: ConfigEntry[] | null;
  /** The tuning rule's names (every nodepool has exactly these); `null` without one day1 enforces. */
  tuning: string[] | null;
}

/**
 * The rule's value (ADR-0029): the configs of every nodepool the flavor sets,
 * which must agree by name and list `nm-conf` once; `null` when they don't
 * (day1 then reports the rule in `warnings` and does not enforce it).
 */
function ruleEntries(values: Record<string, unknown>): ConfigEntry[] | null {
  const pools = values[NODEPOOLS];
  if (!Array.isArray(pools) || pools.length === 0) return null;
  const lists = pools.map((pool) => (isMap(pool) && Array.isArray(pool[CONFIGS]) ? pool[CONFIGS] : null));
  if (lists.some((list) => list === null)) return null;
  const names = (list: unknown[]) =>
    list.map((entry) => (isMap(entry) && typeof entry.name === "string" && entry.name ? entry.name : JSON.stringify(entry)));
  const first = names(lists[0]!);
  const sorted = (items: string[]) => [...items].sort().join("\u0000");
  if (lists.some((list) => sorted(names(list!)) !== sorted(first))) return null;
  if (first.filter((name) => name === NETWORK_CONFIG).length !== 1) return null;
  return first.map((name) => ({ name }));
}

/**
 * The locks day1 enforces for this flavor: its `enforced_locks` (§5). A day1
 * that predates that field is answered by the same rules, repeated here.
 */
export function flavorLocks(spec: SpecEntry): FlavorLocks {
  const values = spec.spec.day1.values ?? {};
  const locked = new Map<string, unknown>();
  let rule: ConfigEntry[] | null = null;
  let tuning: string[] | null = null;
  for (const path of spec.enforced_locks ?? spec.spec.day1.locked_paths ?? []) {
    if (path === CONFIGS_RULE) {
      rule = ruleEntries(values);
      continue;
    }
    if (path === TUNING_RULE) {
      tuning = tuningRuleNames(values);
      continue;
    }
    if (!LOCKABLE.some((shape) => shape.test(path))) continue;
    const value = lookup(values, path);
    if (value !== undefined) locked.set(path, value);
  }
  // The rule covers every nodepool: a position's configs lock beside it is not enforced
  if (rule) for (const path of [...locked.keys()]) if (isConfigsPath(path)) locked.delete(path);
  for (const [path, name] of poolNames(values)) locked.set(path, name);
  return { values: locked, rule, tuning };
}

/**
 * Each named flavor nodepool's name (ADR-0075): a logical nodepool is the
 * flavor's, so its name is never changed at create (day1 refuses another).
 * One without a name (saved before names were required) is named here, as before.
 */
function poolNames(values: Record<string, unknown>): [string, string][] {
  const pools = Array.isArray(values[NODEPOOLS]) ? values[NODEPOOLS] : [];
  return pools.flatMap((pool, i): [string, string][] => {
    const name = isMap(pool) && typeof pool[SUFFIX_INPUT] === "string" ? pool[SUFFIX_INPUT].trim() : "";
    return name ? [[`${NODEPOOLS}[${i}].${SUFFIX_INPUT}`, name]] : [];
  });
}

/** The badge under each rule-locked field: configs whose names are fixed, tuning fixed on every nodepool. */
export function ruleLockLabels(locks: FlavorLocks, nodepools: number): Record<string, string> {
  const labels: Record<string, string> = {};
  for (let i = 0; i < nodepools; i++) {
    if (locks.rule) labels[nodepoolConfigsPath(i)] = "names locked";
    if (locks.tuning) labels[tuningPath(i)] = "locked on every nodepool";
  }
  return labels;
}
