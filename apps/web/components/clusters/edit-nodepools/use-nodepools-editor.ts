"use client";

/**
 * Edit cluster's Nodepools view as data and actions (ADR-0075): each logical
 * nodepool's card (its rows, its configuration and the flavor's locks on it,
 * its one scale-down policy, its nodes, whether the edit changed it), the
 * NodePools of no logical nodepool, and what each control writes to the text:
 * the replicas of a NodePool the edit adds (`withReplicas`; an existing
 * one's are Scale's, `scale-owned.ts`), a new NodePool copied from another
 * of its logical nodepool (`withNodepoolFrom`), an empty NodePool deleted
 * (`withoutNodepool`), the policy on every NodePool of it (`withPoolPolicy`).
 * A write the text's layout does not allow is `refuse`d, the text unchanged.
 */

import { useMemo } from "react";
import { clusterTabHref } from "@/lib/cluster-tabs";
import { load } from "@/lib/infra-envs";
import { renderedName } from "@/lib/nodepool-names";
import { filePolicies } from "@/lib/nodepool-policy";
import { withNodepoolFrom, withoutNodepool, withReplicas } from "@/lib/nodepool-text";
import type { MceZones, NodeType } from "@/types";
import { knownTypes } from "./add-type";
import { baseReplicas, poolSignatures, type BaseReplicas } from "./changes";
import { configChips, poolLocks, type ConfigChip, type PoolLocks } from "./config";
import { entriesOf, poolViews, type PoolView, type ZoneRowView } from "./model";
import { poolPolicy, withPoolPolicy, type PoolPolicy } from "./policy";
import { ownedRow, scaleOwned } from "./scale-owned";
import { isEmptyPool, useFlavor, useHubPools, useMceNodeTypes, useMceZones } from "./use-edit-nodepools";

/** Where the view reads the flavor, the MCE and the hub. */
export interface PoolsSource {
  /** The cluster file's name and its `?site=&mce=` query: the hub's NodePools. */
  name: string;
  where: string;
  mce: string;
  /** The chart's `clusterName`: an unnamed NodePool is `<clusterName>-<infraEnv>` on the hub. */
  clusterName: string;
  /** The cluster's flavor; `null` without one. */
  flavor: string | null;
}

/** One logical nodepool's card. */
export interface PoolCard {
  pool: PoolView;
  chips: ConfigChip[];
  locks: PoolLocks;
  /** `null`: no policy shown (the template writes none and no NodePool has one, or it has no NodePool). */
  policy: PoolPolicy;
  /** Its NodePools differ from the file the edit began from. */
  changed: boolean;
  /** Its nodes, every zone's replicas summed. */
  nodes: number;
}

/** What a card does to the text, and what it reads to offer it. */
export interface PoolActions {
  setReplicas: (pool: PoolView, row: ZoneRowView, replicas: number) => void;
  remove: (row: ZoneRowView) => void;
  addNodeType: (pool: PoolView, name: string) => void;
  setPolicy: (card: PoolCard, policy: string | null) => void;
  /** Whether a row's replicas are Scale's (an existing NodePool's): shown, never stepped. */
  byScale: (row: ZoneRowView) => boolean;
  /** The cluster page's Nodes tab, where Scale sizes an existing NodePool. */
  nodesHref: string;
  /** Whether a row's NodePool is empty, 0 replicas and no node on the hub: only then may it be deleted. */
  isEmpty: (row: ZoneRowView) => boolean;
  /** Live status is off: an empty NodePool cannot be known, so none is offered for deletion. */
  statusOff: boolean;
  /** The MCE's node types as day1 listed them: `undefined` while read, `null` when not listed. */
  nodeTypes: readonly NodeType[] | null | undefined;
  zones: MceZones | null | undefined;
  /** The file's NodePools when the edit began, by name. */
  base: BaseReplicas;
  /** The flavor's name, for its locks' tooltips. */
  flavor: string | null;
}

const members = (pool: PoolView): number[] => pool.types.flatMap((t) => t.rows.flatMap((r) => (r.index === null ? [] : [r.index])));
const nodesOf = (pool: PoolView): number => pool.types.flatMap((t) => t.rows).reduce((sum, r) => sum + (r.replicas ?? 0), 0);

export function useNodepoolsEditor({ text, base, onChange, source, added, setAdded, refuse, showPolicy }: {
  text: string;
  base: string;
  onChange: (text: string) => void;
  source: PoolsSource;
  /** The node types added to each logical nodepool, by its name, kept by the editor across its views. */
  added: Readonly<Record<string, readonly string[]>>;
  setAdded: (update: (prev: Readonly<Record<string, readonly string[]>>) => Record<string, readonly string[]>) => void;
  /** Says what could not be written, or `null` once a write passes. */
  refuse: (what: string | null) => void;
  /** The template writes the policy, or a NodePool already has one (ADR-0062). */
  showPolicy: boolean;
}) {
  const flavor = useFlavor(source.flavor);
  const listed = useMceNodeTypes(source.mce);
  const zones = useMceZones(source.mce);
  const { pools: hub, off: statusOff } = useHubPools(source.name, source.where);
  const nodeTypes = useMemo(() => knownTypes(listed, zones, added), [listed, zones, added]);
  const entries = useMemo(() => entriesOf(load(text)), [text]);
  const baseEntries = useMemo(() => entriesOf(load(base)), [base]);
  const view = useMemo(() => poolViews(entries, flavor.names, nodeTypes, added), [entries, flavor.names, nodeTypes, added]);
  const before = useMemo(() => poolSignatures(baseEntries, flavor.names, nodeTypes), [baseEntries, flavor.names, nodeTypes]);
  const now = useMemo(() => poolSignatures(entries, flavor.names, nodeTypes), [entries, flavor.names, nodeTypes]);
  const was = useMemo(() => baseReplicas(baseEntries), [baseEntries]);
  const owned = useMemo(() => scaleOwned(entries, baseEntries), [entries, baseEntries]);
  const policies = useMemo(() => filePolicies(text), [text]);

  const cards = view.pools.map((pool): PoolCard => {
    const locks = poolLocks(flavor.locks, pool.flavor ? (flavor.names ?? []).indexOf(pool.name) : -1);
    const policy = showPolicy ? poolPolicy(policies, members(pool)) : null;
    const source = pool.source === null ? undefined : entries[pool.source];
    return { pool, locks, chips: configChips(source, locks), policy, changed: now.get(pool.name) !== before.get(pool.name), nodes: nodesOf(pool) };
  });
  const others = view.others.map((index) => ({ index, name: renderedName(entries[index], source.clusterName) ?? `nodepool[${index}]` }));

  const apply = (edited: string | null, what: string) => {
    refuse(edited === null ? what : null);
    if (edited !== null) onChange(edited);
  };
  const actions: PoolActions = {
    nodeTypes: listed,
    zones,
    statusOff,
    base: was,
    flavor: flavor.name,
    byScale: (row) => ownedRow(row, owned),
    nodesHref: clusterTabHref(source.name, source.where, "nodes"),
    isEmpty: (row) =>
      row.index !== null && isEmptyPool(entries[row.index]?.replicas, hub, renderedName(entries[row.index], source.clusterName) ?? row.name),
    remove: (row) => row.index !== null && apply(withoutNodepool(text, row.index), `delete NodePool ${row.name}`),
    addNodeType: (pool, name) => setAdded((prev) => ({ ...prev, [pool.name]: [...(prev[pool.name] ?? []), name] })),
    setPolicy: (card, policy) => apply(withPoolPolicy(text, members(card.pool), policy), `set the scale-down policy of ${card.pool.name || "no name"}`),
    setReplicas: (pool, row, replicas) => {
      if (ownedRow(row, owned)) return; // Scale's: day1 refuses the change
      if (row.index !== null) return apply(withReplicas(text, row.index, replicas), `set the replicas of ${row.name}`);
      if (replicas === 0 || pool.source === null) return;
      apply(
        withNodepoolFrom(text, pool.source, { name: row.name, infraEnv: row.infraEnv, replicas, zone: row.zone, byAgentLabel: row.byAgentLabel }),
        `add NodePool ${row.name}`
      );
    },
  };
  return { cards, others, actions };
}
