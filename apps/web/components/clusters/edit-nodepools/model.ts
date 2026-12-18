/**
 * Edit cluster's Nodepools view, its pure part (ADR-0075): the file's
 * NodePools as logical nodepools (`lib/logical-names.ts` `editGroups`), each
 * as its node types, each node type as one row per zone: a NodePool the file
 * has, or a zone of the MCE's node type with none yet (at 0: raising it adds
 * one, copied from another NodePool of the logical nodepool).
 */

import { editGroups, memberName, type NamedMember } from "@/lib/logical-names";
import { entryZone } from "@/lib/logical-pools";
import { ZONE_LABEL } from "@/lib/zone-labels";
import type { NodeType } from "@/types";

export type Entry = Record<string, unknown>;

/** One row: a zone of a node type, and the NodePool the file has there, if any. */
export interface ZoneRowView {
  zone: string | null;
  infraEnv: string;
  /** Its NodePool's name: the file's, or the one raising the row writes. */
  name: string;
  /** The file entry; `null` while the zone has no NodePool. */
  index: number | null;
  /** The file's replicas; 0 for a zone with no NodePool, `null` when the file's is not a whole number. */
  replicas: number | null;
  /** A zone of an InfraEnv split by its Agents' zone labels (ADR-0073). */
  byAgentLabel: boolean;
}

export interface TypeView {
  nodeType: string;
  rows: ZoneRowView[];
}

export interface PoolView {
  name: string;
  /** One of the flavor's logical nodepools. */
  flavor: boolean;
  types: TypeView[];
  /** The entry a new NodePool copies its configuration from; `null` when the nodepool has none. */
  source: number | null;
  /** The NodePools whose configuration is not the first's. */
  differing: string[];
}

const isMap = (value: unknown): value is Entry => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** What one configuration of a logical nodepool is: every NodePool of it has the same (ADR-0072). */
const CONFIG_KEYS = ["configs", "nodeLabels", "tuningConfig", "annotations", "labels"] as const;

/** A NodePool's zone on its Nodes is its own, never part of the one configuration. */
function withoutZone(labels: unknown): unknown {
  if (!isMap(labels)) return labels;
  return Object.fromEntries(Object.entries(labels).filter(([key]) => key !== ZONE_LABEL));
}

const configOf = (entry: Entry) =>
  JSON.stringify(CONFIG_KEYS.map((key) => (key === "nodeLabels" ? withoutZone(entry[key]) : entry[key]) ?? null));

/** The parsed file's entries, each a map. */
export function entriesOf(doc: Entry | null): Entry[] {
  const pools = doc && Array.isArray(doc.nodepool) ? doc.nodepool : [];
  return pools.map((p: unknown) => (isMap(p) ? p : {}));
}

/** What grouping reads of an entry: its name, InfraEnv and own zone. */
export const readEntry = (e: Entry) => ({
  name: text(e.name) || null,
  infraEnv: text(e.infraEnvName) || null,
  zone: entryZone(e.matchAgentLabels, e.nodeLabels),
});

const whole = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);

function memberRow(member: NamedMember<Entry>, byAgentLabel: boolean): ZoneRowView {
  return {
    zone: member.zone,
    infraEnv: member.infraEnv,
    name: text(member.entry.name),
    index: member.index,
    // A file entry without replicas gets the template's 2
    replicas: member.entry.replicas === undefined ? 2 : whole(member.entry.replicas),
    byAgentLabel,
  };
}

/** A node type's rows: each zone of the MCE's node type (its NodePool, or none yet), then its NodePools the list lacks. */
function typeRows(pool: string, listed: NodeType | undefined, members: NamedMember<Entry>[]): ZoneRowView[] {
  const split = Boolean(listed?.zone_label);
  const left = [...members];
  const rows: ZoneRowView[] = (listed?.zones ?? []).map((z) => {
    const at = left.findIndex((m) => m.infraEnv === z.infra_env && (!split || m.zone === z.zone));
    if (at >= 0) return memberRow(left.splice(at, 1)[0], split);
    const base = split && z.zone ? `${z.infra_env}-${z.zone}` : z.infra_env;
    return { zone: z.zone, infraEnv: z.infra_env, name: memberName(base, pool), index: null, replicas: 0, byAgentLabel: split };
  });
  return [...rows, ...left.map((m) => memberRow(m, split))];
}

/**
 * The view's logical nodepools: the flavor's names first (each even with no
 * NodePool), then any other name the file has; each with its node types, the
 * file's and those `added` here (by name, by logical nodepool), each with its
 * rows. `others` are the NodePools named by no rule, shown apart.
 */
export function poolViews(
  entries: Entry[],
  names: readonly string[] | null,
  nodeTypes: readonly NodeType[] | null | undefined,
  added: Readonly<Record<string, readonly string[]>>
): { pools: PoolView[]; others: number[] } {
  const { pools, others } = editGroups(entries, readEntry, names, nodeTypes);
  const views = pools.map((pool): PoolView => {
    const types = pool.types.map((group) => ({
      nodeType: group.nodeType,
      rows: typeRows(pool.name, nodeTypes?.find((t) => t.name === group.nodeType), group.members),
    }));
    for (const name of added[pool.name] ?? []) {
      const listed = nodeTypes?.find((t) => t.name === name);
      if (listed && !types.some((t) => t.nodeType === name)) types.push({ nodeType: name, rows: typeRows(pool.name, listed, []) });
    }
    const members = pool.types.flatMap((t) => t.members);
    const first = members[0];
    const differing = first
      ? members.filter((m) => configOf(m.entry) !== configOf(first.entry)).map((m) => text(m.entry.name) || m.infraEnv)
      : [];
    return { name: pool.name, flavor: pool.flavor, types, source: first?.index ?? null, differing };
  });
  // A file with NodePools named by no rule is read by position (an older cluster): a flavor name it has no NodePool of says nothing there
  const shown = others.length > 0 ? views.filter((v) => v.types.length > 0) : views;
  return { pools: shown, others: others.map((o) => o.index) };
}
