/**
 * Which of an edit's NodePools Scale sizes (ADR-0062 decision 5; ADR-0075's
 * second 2026-12-18 amendment). Scale is on in every production (the user,
 * 2026-12-18), and while it is on an existing NodePool's replicas change only
 * through update-nodepool: day1 refuses an edit that changes the replicas of
 * a NodePool the base file has (`replicas_ownership.replicas_changes`), the
 * file on `main`, or for an edit of a pending merge request the file on its
 * target branch. So Edit cluster shows those replicas read-only and steps
 * only the NodePools the edit adds.
 *
 * Matched as day1 matches them, by `entryKey` (day1's `entry_key`): a
 * NodePool the edit names `c200-mtl-az1` is not the one the base file's
 * chart derives from the same InfraEnv, and of two entries of one NodePool
 * only the first is the base's (day1 compares the first).
 */

import { entryKey } from "@/lib/nodepool-names";
import type { Entry, ZoneRowView } from "./model";

export interface ScaleOwned {
  /** The edit's entries Scale sizes, by index. */
  indexes: ReadonlySet<number>;
  /** The base file's NodePools, by key: a zone with no NodePool now whose NodePool is one of these was deleted by the edit. */
  keys: ReadonlySet<string>;
}

/** The NodePools of `entries` (the edit) that `base` (the file on `main`, or a pending MR's target branch) has. */
export function scaleOwned(entries: readonly Entry[], base: readonly Entry[]): ScaleOwned {
  const keys = new Set(base.map((entry, index) => entryKey(index, entry)));
  const seen = new Set<string>();
  const indexes = new Set<number>();
  entries.forEach((entry, index) => {
    const key = entryKey(index, entry);
    if (keys.has(key) && !seen.has(key)) indexes.add(index);
    seen.add(key);
  });
  return { indexes, keys };
}

/**
 * Whether a zone's replicas are Scale's: its NodePool is the base file's,
 * or (a zone with none now) the one raising it would write, named as the
 * row says, is (an existing NodePool the edit deleted).
 */
export const ownedRow = (row: Pick<ZoneRowView, "index" | "name">, owned: ScaleOwned): boolean =>
  row.index !== null ? owned.indexes.has(row.index) : owned.keys.has(row.name);
