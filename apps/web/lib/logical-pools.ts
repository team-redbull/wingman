/**
 * A cluster file's NodePools as logical nodepools (ADR-0072): the NodePools
 * whose InfraEnvs are one node type and whose names carry one suffix
 * (`<InfraEnv>[-<suffix>]`, ADR-0071; a derived name has none) are one
 * logical nodepool, a NodePool per zone with the same config, in the order
 * the first of each appears. A NodePool named off the rule, or drawing from
 * no InfraEnv, is one alone. Read from the names alone, as day1's drift reads
 * them (`wingman_day1.domain.logical_pools`).
 *
 * A NodePool on an InfraEnv off the convention with a zone of its own (its
 * Agent selector's, `matchAgentLabels`, else its zone label's: ADR-0073) is
 * named `<InfraEnv>-<zone>[-<suffix>]`: its suffix is what follows the zone,
 * and it never groups with a NodePool of that InfraEnv that has no zone.
 */

import { nodeTypeOf, parseInfraEnvName, zoneOf } from "@/lib/node-types";
import { followsRule } from "@/lib/nodepool-names";
import { ZONE_LABEL } from "@/lib/zone-labels";
import type { NodeType } from "@/types";

/** What grouping reads of a file entry: its written `name`, its InfraEnv and its own zone ({@link entryZone}). */
export interface PoolNames {
  name: string | null | undefined;
  infraEnv: string | null | undefined;
  zone?: string | null;
}

const labelOf = (labels: unknown): string | null => {
  const value = labels && typeof labels === "object" && !Array.isArray(labels) ? (labels as Record<string, unknown>)[ZONE_LABEL] : undefined;
  return typeof value === "string" && value ? value : null;
};

/** A file entry's own zone: its `matchAgentLabels`' zone, else its `nodeLabels`' (ADR-0073). */
export const entryZone = (matchAgentLabels: unknown, nodeLabels: unknown): string | null => labelOf(matchAgentLabels) ?? labelOf(nodeLabels);

/** What the entry's name starts with: `<InfraEnv>-<zone>` when it carries the zone of an InfraEnv off the convention. */
function baseOf({ name, infraEnv, zone }: PoolNames & { infraEnv: string }): string {
  if (!zone || parseInfraEnvName(infraEnv)) return infraEnv;
  const zoned = `${infraEnv}-${zone}`;
  return name && followsRule(name, zoned) ? zoned : infraEnv;
}

/** `node type\u0000suffix\u0000zoned`, or `null` when the entry groups with no other. */
function logicalKey(names: PoolNames): string | null {
  const { name, infraEnv } = names;
  if (!infraEnv) return null;
  const base = baseOf({ ...names, infraEnv });
  const zoned = base === infraEnv ? "" : "zoned";
  if (!name || name === base) return `${nodeTypeOf(infraEnv)}\u0000\u0000${zoned}`;
  if (!followsRule(name, base)) return null;
  return `${nodeTypeOf(infraEnv)}\u0000${name.slice(base.length + 1)}\u0000${zoned}`;
}

export interface LogicalPool<T> {
  /** `null` for an entry that is a group alone. */
  nodeType: string | null;
  suffix: string;
  /** The entries, in file order, with their index in the file. */
  members: { index: number; entry: T; zone: string | null }[];
}

/** The entries grouped, each group where its first entry is. */
export function logicalPools<T>(entries: readonly T[], read: (entry: T) => PoolNames, nodeTypes?: readonly NodeType[] | null): LogicalPool<T>[] {
  const groups: { key: string | null; pool: LogicalPool<T> }[] = [];
  entries.forEach((entry, index) => {
    const names = read(entry);
    const key = logicalKey(names);
    const own = names.infraEnv && !parseInfraEnvName(names.infraEnv) ? (names.zone ?? null) : null;
    const member = { index, entry, zone: own ?? (names.infraEnv ? zoneOf(names.infraEnv, nodeTypes) : null) };
    const found = key === null ? undefined : groups.find((g) => g.key === key);
    if (found) {
      found.pool.members.push(member);
      return;
    }
    const [nodeType, suffix] = key === null ? [null, ""] : key.split("\u0000");
    groups.push({ key, pool: { nodeType, suffix, members: [member] } });
  });
  return groups.map((g) => g.pool);
}

/** `r760-mtl`, `r760-mtl · gpu` with a suffix: a logical nodepool in a customer's words. */
export const groupLabel = (pool: { nodeType: string | null; suffix: string }): string =>
  pool.nodeType === null ? "" : pool.suffix ? `${pool.nodeType} · ${pool.suffix}` : pool.nodeType;
