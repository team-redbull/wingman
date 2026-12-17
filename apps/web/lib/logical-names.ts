/**
 * A logical nodepool by its name (ADR-0075): a name, one configuration and
 * NodePools on one or more node types. Its name is its flavor nodepool's
 * `name_suffix`, and its NodePools are named `<InfraEnv>-<name>` (ADR-0071;
 * `<InfraEnv>-<zone>-<name>` on an InfraEnv split by its Agents' zones,
 * ADR-0073). A flavor nodepool saved before names were required has the empty
 * name: its NodePools are `<InfraEnv>`, as every cluster made from it has.
 *
 * Day1 reads a file the same way (`wingman_day1.domain.logical_pools`, `by_name`): **by
 * name** when the flavor's names are unique and every NodePool of the file is
 * named `<base>[-<name>]` for one of them, each flavor nodepool then holding
 * the NodePools of its name (none at all is not drift: a row at 0 writes no
 * NodePool); else by position, as before (`lib/logical-pools.ts`).
 */

import { nodeTypeOf, parseInfraEnvName, zoneOf } from "@/lib/node-types";
import { followsRule, SUFFIX_INPUT } from "@/lib/nodepool-names";
import type { NodeType } from "@/types";
import type { PoolNames } from "@/lib/logical-pools";

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The part of a flavor document this reads: its nodepools' structure and values. */
export interface FlavorDay1 {
  structure?: Record<string, unknown> | null;
  values?: Record<string, unknown> | null;
}

/**
 * A flavor's logical nodepools' names, in its order: each nodepool's
 * `name_suffix`, `""` for one without (saved before names were required).
 * `null` without a flavor.
 */
export function flavorNames(day1: FlavorDay1 | null | undefined): string[] | null {
  if (!day1) return null;
  const structure = Array.isArray(day1.structure?.nodepools) ? day1.structure.nodepools : [];
  const values = Array.isArray(day1.values?.nodepools) ? day1.values.nodepools : [];
  return Array.from({ length: Math.max(structure.length, values.length) }, (_, i) => text(isMap(values[i]) ? values[i][SUFFIX_INPUT] : ""));
}

/** Whether every name is another: only then is a file read by name. */
const uniqueNames = (names: readonly string[]): boolean => new Set(names).size === names.length;

/** What a NodePool's name starts with: `<InfraEnv>-<zone>` when it carries the zone of an InfraEnv off the convention. */
function baseOf({ name, infraEnv, zone }: PoolNames & { infraEnv: string }): string {
  if (!zone || parseInfraEnvName(infraEnv)) return infraEnv;
  const zoned = `${infraEnv}-${zone}`;
  return name && followsRule(name, zoned) ? zoned : infraEnv;
}

/**
 * A file entry's logical nodepool name: `""` for a NodePool named its base,
 * `<s>` for `<base>-<s>`; `null` for one not named by the rule (the chart's
 * derived `<clusterName>-<InfraEnv>`, a name of another shape, no InfraEnv).
 */
export function nameOf(names: PoolNames): string | null {
  const { name, infraEnv } = names;
  if (!infraEnv || !name) return null;
  const base = baseOf({ ...names, infraEnv });
  if (name === base) return "";
  return followsRule(name, base) ? name.slice(base.length + 1) : null;
}

/** One NodePool of a logical nodepool: the file entry, its index and its zone. */
export interface NamedMember<T> {
  index: number;
  entry: T;
  infraEnv: string;
  zone: string | null;
}

/** A logical nodepool's NodePools of one node type, in file order. */
export interface NodeTypeGroup<T> {
  nodeType: string;
  members: NamedMember<T>[];
}

/** A logical nodepool: its name (`""` the empty name) and its node types, each where its first NodePool is. */
export interface NamedPool<T> {
  name: string;
  /** One of the flavor's (`true`), or only the file's (an older cluster's, or an edit's). */
  flavor: boolean;
  types: NodeTypeGroup<T>[];
}

function member<T>(entry: T, index: number, names: PoolNames, nodeTypes?: readonly NodeType[] | null): NamedMember<T> {
  const infraEnv = names.infraEnv ?? "";
  const own = !parseInfraEnvName(infraEnv) ? (names.zone ?? null) : null;
  return { index, entry, infraEnv, zone: own ?? zoneOf(infraEnv, nodeTypes) };
}

function add<T>(pool: NamedPool<T>, found: NamedMember<T>): void {
  const nodeType = nodeTypeOf(found.infraEnv);
  const group = pool.types.find((g) => g.nodeType === nodeType);
  if (group) group.members.push(found);
  else pool.types.push({ nodeType, members: [found] });
}

/**
 * The file's NodePools by logical nodepool, when it is read by name: the
 * flavor's names unique, and every entry named `<base>[-<name>]` for one of
 * them. Every flavor nodepool is in the answer, in the flavor's order, with
 * no node type when it has no NodePool. `null` when the file is read by
 * position (no flavor, names not unique, an entry named otherwise, or none).
 */
export function byName<T>(
  entries: readonly T[],
  read: (entry: T) => PoolNames,
  names: readonly string[] | null,
  nodeTypes?: readonly NodeType[] | null
): NamedPool<T>[] | null {
  if (!names || names.length === 0 || !uniqueNames(names) || entries.length === 0) return null;
  const pools: NamedPool<T>[] = names.map((name) => ({ name, flavor: true, types: [] }));
  for (const [index, entry] of entries.entries()) {
    const own = read(entry);
    const name = nameOf(own);
    const pool = name === null ? undefined : pools.find((p) => p.name === name);
    if (!pool) return null;
    add(pool, member(entry, index, own, nodeTypes));
  }
  return pools;
}

/**
 * The file's NodePools by logical nodepool while it is edited: the flavor's
 * names first (each even without a NodePool), then each other name the file
 * has, in the order it first appears; the NodePools named by no rule are
 * `others`, in file order.
 */
export function editGroups<T>(
  entries: readonly T[],
  read: (entry: T) => PoolNames,
  names: readonly string[] | null,
  nodeTypes?: readonly NodeType[] | null
): { pools: NamedPool<T>[]; others: { index: number; entry: T }[] } {
  const pools: NamedPool<T>[] = [...new Set(names ?? [])].map((name) => ({ name, flavor: true, types: [] }));
  const others: { index: number; entry: T }[] = [];
  for (const [index, entry] of entries.entries()) {
    const own = read(entry);
    const name = nameOf(own);
    if (name === null) {
      others.push({ index, entry });
      continue;
    }
    let pool = pools.find((p) => p.name === name);
    if (!pool) {
      pool = { name, flavor: false, types: [] };
      pools.push(pool);
    }
    add(pool, member(entry, index, own, nodeTypes));
  }
  return { pools, others };
}

/** `primary`, or "no name" for the empty name: a logical nodepool in a customer's words. */
export const poolLabel = (name: string): string => name || "no name";

/** A NodePool's name in a logical nodepool: `<base>-<name>`, or `<base>` for the empty name. */
export const memberName = (base: string, name: string): string => (name ? `${base}-${name}` : base);
