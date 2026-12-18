/**
 * A logical nodepool's one scale-down policy (ADR-0062; ADR-0075 point 4 and
 * its 2026-12-18 amendment): part of its one configuration, so the editor
 * sets it once for every NodePool of it, each NodePool's
 * `redbull.io/scale-down-policy` annotation written as `withPolicy` writes
 * one. While its NodePools differ it is `mixed`, until one is chosen. A
 * NodePool of no logical nodepool keeps its policy edited in YAML.
 */

import { withPolicy, type FilePolicy } from "@/lib/nodepool-policy";

/** Its NodePools' one policy (`null`: the platform default), `"mixed"` while they differ, `null` with no NodePool. */
export type PoolPolicy = { policy: string | null } | "mixed" | null;

/** The policy of the NodePools at `indexes`, read from the file's `policies`. */
export function poolPolicy(policies: readonly FilePolicy[] | null, indexes: readonly number[]): PoolPolicy {
  const own = indexes.map((index) => policies?.find((p) => p.index === index)?.policy ?? null);
  if (own.length === 0) return null;
  return own.every((policy) => policy === own[0]) ? { policy: own[0] } : "mixed";
}

/** `text` with `policy` on every NodePool at `indexes`, every other line kept; `null` when one of them is in a layout this cannot edit. */
export function withPoolPolicy(text: string, indexes: readonly number[], policy: string | null): string | null {
  let next: string | null = text;
  for (const index of indexes) {
    next = withPolicy(next, index, policy);
    if (next === null) return null;
  }
  return next;
}
