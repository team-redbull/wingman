/**
 * What an edit changed, against the file it began from (`base`): each zone
 * cell's NodePool (kept with its replicas, added, deleted, or none either
 * way), and whether a logical nodepool's NodePools differ at all (its card's
 * dot). NodePools are matched by name: an existing one is never renamed.
 */

import { editGroups } from "@/lib/logical-names";
import type { NodeType } from "@/types";
import { readEntry, type Entry, type ZoneRowView } from "./model";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** A NodePool of the file the edit began from: its replicas as a row reads them (missing: the template's 2). */
export type BaseReplicas = ReadonlyMap<string, number | null>;

/** The base file's NodePools by their written name. */
export function baseReplicas(entries: readonly Entry[]): BaseReplicas {
  return new Map(
    entries
      .filter((e) => text(e.name))
      .map((e) => [text(e.name), e.replicas === undefined ? 2 : typeof e.replicas === "number" ? e.replicas : null])
  );
}

export interface CellChange {
  /** `kept`: in both; `added` or `deleted` by this edit; `none`: a zone with no NodePool before or now. */
  kind: "kept" | "added" | "deleted" | "none";
  /** Its replicas when the edit began; `null` when it had no NodePool (or not a whole number). */
  was: number | null;
  changed: boolean;
}

export function cellChange(row: ZoneRowView, base: BaseReplicas): CellChange {
  const before = base.has(row.name);
  const was = base.get(row.name) ?? null;
  if (row.index !== null) return before ? { kind: "kept", was, changed: was !== row.replicas } : { kind: "added", was: null, changed: true };
  return before ? { kind: "deleted", was, changed: true } : { kind: "none", was: null, changed: false };
}

/** Each logical nodepool's NodePools, by name and whole entry, as one text: two files' agree when nothing of it changed. */
export function poolSignatures(entries: readonly Entry[], names: readonly string[] | null, nodeTypes?: readonly NodeType[] | null): Map<string, string> {
  const { pools } = editGroups(entries, readEntry, names, nodeTypes);
  return new Map(
    pools.map((pool) => {
      const members = pool.types.flatMap((t) => t.members).map((m) => [text(m.entry.name), m.entry] as const);
      return [pool.name, JSON.stringify(members.sort(([a], [b]) => a.localeCompare(b)))];
    })
  );
}
