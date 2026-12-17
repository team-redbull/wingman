/**
 * The cluster page's Node pools card, grouped (ADR-0072, ADR-0075): by
 * logical nodepool name and node type when the file is read by name
 * (`lib/logical-names.ts` `byName`: the cluster's flavor names every one of
 * its NodePools), each group a heading above its NodePools, a flavor
 * nodepool with no NodePool a heading alone; else, as before, by node type
 * and suffix, a heading above each group of several. The MCE's NodePools the
 * file does not list come last.
 */

import { byName, poolLabel } from "@/lib/logical-names";
import { entryZone, groupLabel, logicalPools } from "@/lib/logical-pools";
import { isUnzoned } from "@/lib/node-types";
import { plural } from "@/lib/utils";
import type { NodePoolNodes, NodePoolValues } from "@/types";
import type { PoolRow } from "./nodepool-rows";

export type CardItem =
  | { kind: "head"; key: string; label: string; detail: string; testId: string }
  | { kind: "row"; row: PoolRow; grouped: boolean };

const read = (np: NodePoolValues) => ({ name: np.name, infraEnv: np.infra_env_name, zone: entryZone(null, np.node_labels) });

/** `3 zones, 4 nodes: az1 2 · az2 2 · az3 0, one configuration`. */
function detail(members: { entry: NodePoolValues; zone: string | null }[]): string {
  const total = members.reduce((sum, m) => sum + (m.entry.replicas ?? 0), 0);
  // The node type's unzoned InfraEnv (c300-mtl, ADR-0072 2026-12-17) is "no zone"
  const zones = members.map((m) => `${m.zone ?? (m.entry.infra_env_name && isUnzoned(m.entry.infra_env_name) ? "no zone" : "?")} ${m.entry.replicas ?? "—"}`).join(" · ");
  return `${plural(members.length, "zone")}, ${plural(total, "node")}: ${zones}, one configuration`;
}

/** The card's rows with their headings, in the order shown. */
export function cardItems(rows: PoolRow[], nodepools: NodePoolValues[], names: readonly string[] | null): CardItem[] {
  const fileRow = new Map(rows.flatMap((r) => (r.kind === "file" ? [[r.index, r] as const] : [])));
  const mce = rows.filter((r) => r.kind === "mce").map((row): CardItem => ({ kind: "row", row, grouped: false }));
  const named = byName(nodepools, read, names);
  if (named) {
    const items: CardItem[] = [];
    for (const pool of named) {
      const label = `Nodepool ${poolLabel(pool.name)}`;
      const id = pool.name || "-";
      if (pool.types.length === 0) {
        items.push({ kind: "head", key: `pool-${id}`, label, detail: "no NodePool: every zone at 0", testId: `nodepool-pool-${id}` });
      }
      for (const type of pool.types) {
        items.push({ kind: "head", key: `pool-${id}-${type.nodeType}`, label: `${label} · ${type.nodeType}`, detail: detail(type.members), testId: `nodepool-pool-${id}-${type.nodeType}` });
        for (const member of type.members) {
          const row = fileRow.get(member.index);
          if (row) items.push({ kind: "row", row, grouped: true });
        }
      }
    }
    return [...items, ...mce];
  }
  const groups = logicalPools(nodepools, read).filter((g) => g.members.length > 1);
  const heads = new Map(groups.map((g) => [g.members[0].index, g]));
  const grouped = new Set(groups.flatMap((g) => g.members.map((m) => m.index)));
  const items: CardItem[] = [];
  for (const row of rows) {
    if (row.kind !== "file") continue;
    const group = heads.get(row.index);
    if (group) {
      const index = group.members[0].index;
      items.push({ kind: "head", key: `group-${index}`, label: groupLabel(group), detail: detail(group.members), testId: `nodepool-group-${index}` });
    }
    items.push({ kind: "row", row, grouped: grouped.has(row.index) });
  }
  return [...items, ...mce];
}

/** Whether a file's NodePool is empty (ADR-0075): 0 replicas in the file and, read from the hub, no node. */
export function isEmptyRow(np: NodePoolValues, pool: NodePoolNodes | null, liveKnown: boolean): boolean {
  return liveKnown && np.replicas === 0 && (pool === null || (pool.nodes.length === 0 && pool.ready === 0));
}
