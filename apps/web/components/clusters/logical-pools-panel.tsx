"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Layers } from "lucide-react";
import { load } from "@/lib/infra-envs";
import { renderedName } from "@/lib/nodepool-names";
import { withNodepoolFrom, withoutNodepool, withReplicas } from "@/lib/nodepool-text";
import { entriesOf, poolViews, type PoolView, type ZoneRowView } from "./edit-nodepools/model";
import { PoolBlock, type PoolActions } from "./edit-nodepools/pool-block";
import { isEmptyPool, useFlavorNames, useHubPools, useMceNodeTypes } from "./edit-nodepools/use-edit-nodepools";

/** Where the panel reads the flavor, the MCE and the hub. */
export interface PoolsPanelSource {
  /** The cluster file's name and its `?site=&mce=` query: the hub's NodePools. */
  name: string;
  where: string;
  mce: string;
  /** The chart's `clusterName`: an unnamed NodePool is `<clusterName>-<infraEnv>` on the hub. */
  clusterName: string;
  /** The cluster's flavor; `null` without one. */
  flavor: string | null;
}

/**
 * The file's logical nodepools while it is edited (ADR-0072, ADR-0075): each
 * of the flavor's nodepools by its name, its node types, and one row per zone
 * with its nodes. A row's stepper writes its NodePool's replicas; a zone at 0
 * has no NodePool, and raising it adds one copied from another NodePool of the
 * nodepool (its configuration, its own name, InfraEnv and zone label); **Add
 * node type** gives the nodepool another node type's zones; **Delete
 * NodePool** removes an empty one (0 replicas and, read from the hub, no
 * node; never offered without live status). Every change edits the text
 * below, every other line kept; a layout these edits cannot make is left to
 * the person. A new nodepool comes only from the flavor: day1 refuses a
 * NodePool whose name is none of the cluster's nodepools.
 */
export function LogicalPoolsPanel({ text, onChange, source }: { text: string; onChange: (text: string) => void; source: PoolsPanelSource }) {
  const names = useFlavorNames(source.flavor);
  const nodeTypes = useMceNodeTypes(source.mce);
  const { pools: hub, off: statusOff } = useHubPools(source.name, source.where);
  const [added, setAdded] = useState<Record<string, string[]>>({});
  const [refused, setRefused] = useState<string | null>(null);
  const entries = useMemo(() => entriesOf(load(text)), [text]);
  const { pools, others } = useMemo(() => poolViews(entries, names, nodeTypes, added), [entries, names, nodeTypes, added]);
  if (entries.length === 0 || pools.length === 0) return null;

  const apply = (edited: string | null, what: string) => {
    setRefused(edited === null ? what : null);
    if (edited !== null) onChange(edited);
  };
  const actions: PoolActions = {
    nodeTypes,
    isEmpty: (row) => row.index !== null && isEmptyPool(entries[row.index]?.replicas, hub, renderedName(entries[row.index], source.clusterName) ?? row.name),
    remove: (row) => row.index !== null && apply(withoutNodepool(text, row.index), `delete NodePool ${row.name}`),
    addNodeType: (pool, name) => setAdded((prev) => ({ ...prev, [pool.name]: [...(prev[pool.name] ?? []), name] })),
    setReplicas: (pool: PoolView, row: ZoneRowView, replicas: number) => {
      if (row.index !== null) return apply(withReplicas(text, row.index, replicas), `set the replicas of ${row.name}`);
      if (replicas === 0 || pool.source === null) return;
      apply(
        withNodepoolFrom(text, pool.source, { name: row.name, infraEnv: row.infraEnv, replicas, zone: row.zone, byAgentLabel: row.byAgentLabel }),
        `add NodePool ${row.name}`
      );
    },
  };
  return (
    <section className="border-b border-zinc-800 bg-card text-card-foreground" aria-label="Nodepools" data-testid="edit-logical-pools">
      <p className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5 text-xs font-medium">
        <Layers className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
        Nodepools
        <span className="font-normal text-muted-foreground">
          · each its node types and nodes per zone, one configuration; a zone at 0 has no NodePool. A change edits the file below.
        </span>
      </p>
      <ul className="divide-y divide-border">
        {pools.map((pool) => (
          <PoolBlock key={pool.name} pool={pool} actions={actions} />
        ))}
      </ul>
      {others.length > 0 && (
        <p className="px-3 pb-2 text-xs text-muted-foreground" data-testid="edit-logical-pools-others">
          {others.map((i) => renderedName(entries[i], source.clusterName) ?? `nodepool[${i}]`).join(", ")}: named before the node type and
          zone rule, edited in the file below.
        </p>
      )}
      {statusOff && (
        <p className="px-3 pb-2 text-[11px] text-muted-foreground" data-testid="edit-logical-pools-no-hub">
          Deleting an empty NodePool needs live status: Wingman cannot see the nodes on the MCE.
        </p>
      )}
      {refused !== null && (
        <p role="alert" className="flex items-start gap-1.5 px-3 pb-2.5 text-xs text-status-warning-fg" data-testid="edit-logical-pools-refused">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          The file&apos;s lines are not in a layout this can edit: {refused} in the file below.
        </p>
      )}
    </section>
  );
}
