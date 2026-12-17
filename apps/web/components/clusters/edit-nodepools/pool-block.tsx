"use client";

import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { ReplicasStepper } from "@/components/clusters/scale/replicas-stepper";
import { poolLabel } from "@/lib/logical-names";
import { describeNodeType, zoneLabel } from "@/lib/node-types";
import { cn } from "@/lib/utils";
import type { NodeType } from "@/types";
import type { PoolView, ZoneRowView } from "./model";

/** What a block does to the text, and what it reads to offer it. */
export interface PoolActions {
  /** A row's replicas: its NodePool's, or a new NodePool for a zone that has none. */
  setReplicas: (pool: PoolView, row: ZoneRowView, replicas: number) => void;
  /** Removes an empty NodePool from the text. */
  remove: (row: ZoneRowView) => void;
  addNodeType: (pool: PoolView, name: string) => void;
  /** Whether a row's NodePool is empty, 0 replicas and no node on the hub: only then may it be deleted. */
  isEmpty: (row: ZoneRowView) => boolean;
  /** The MCE's node types, for Add node type; `undefined` while read, `null` when not listed. */
  nodeTypes: readonly NodeType[] | null | undefined;
}

function Row({ pool, row, actions, testId }: { pool: PoolView; row: ZoneRowView; actions: PoolActions; testId: string }) {
  const none = row.index === null;
  const empty = !none && actions.isEmpty(row);
  return (
    <li className="group/pool grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1" data-testid={testId} data-none={none ? "" : undefined}>
      <span className="font-mono text-xs font-medium">{zoneLabel(row.zone, row.infraEnv)}</span>
      <span className={cn("min-w-0 truncate font-mono text-[11px]", none ? "text-muted-foreground/70 italic" : "text-muted-foreground")} title={row.name}>
        {none ? `no NodePool · raising adds ${row.name}` : row.name}
      </span>
      <div className="flex items-center gap-2">
        {row.replicas === null ? (
          <span className="text-xs text-muted-foreground">edit in the file</span>
        ) : (
          <ReplicasStepper
            name={`${row.name} (${poolLabel(pool.name)})`}
            value={row.replicas}
            onValue={(value) => Number.isInteger(value) && actions.setReplicas(pool, row, value)}
            disabled={false}
            changed={false}
            quiet
          />
        )}
        {empty && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-muted-foreground hover:text-destructive"
            onClick={() => actions.remove(row)}
            aria-label={`Delete NodePool ${row.name}`}
            data-testid={`${testId}-delete`}
          >
            <Trash2 /> Delete NodePool
          </Button>
        )}
      </div>
    </li>
  );
}

function AddType({ pool, actions, testId }: { pool: PoolView; actions: PoolActions; testId: string }) {
  if (!actions.nodeTypes || pool.source === null) return null;
  const used = new Set(pool.types.map((t) => t.nodeType));
  const options = actions.nodeTypes
    .filter((t) => !used.has(t.name) && t.zones.length > 0)
    .map((t) => ({ value: t.name, label: t.name, description: describeNodeType(t) }));
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <Plus className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <Combobox
        className="w-56"
        options={options}
        value={null}
        onValueChange={(name) => name && actions.addNodeType(pool, name)}
        disabled={options.length === 0}
        placeholder={options.length === 0 ? "No other node type on this MCE" : "Add node type…"}
        searchPlaceholder="Search node types…"
        emptyMessage="No node type matches."
        aria-label={`Nodepool ${poolLabel(pool.name)}: add node type`}
        data-testid={`${testId}-add-node-type`}
      />
      <span className="text-[11px] text-muted-foreground">its zones start at 0; raising one adds its NodePool</span>
    </div>
  );
}

/**
 * One logical nodepool while the file is edited (ADR-0075): its name, each
 * node type with a row per zone (a NodePool's stepper writes its replicas; a
 * zone with none shows 0, and raising it adds one with this nodepool's
 * configuration), **Delete NodePool** on an empty one, **Add node type**, and a
 * warning when a NodePool's configuration is no longer the others'.
 */
export function PoolBlock({ pool, actions }: { pool: PoolView; actions: PoolActions }) {
  const testId = `edit-pool-${pool.name || "-"}`;
  return (
    <li className="space-y-1.5 px-3 py-2.5 text-xs" data-testid={testId}>
      <p className="flex flex-wrap items-center gap-x-2">
        <span className="font-medium">Nodepool <span className="font-mono">{poolLabel(pool.name)}</span></span>
        {!pool.flavor && <span className="rounded-full border px-1.5 text-[10px] text-muted-foreground" title="Not one of the flavor's nodepools: kept, never added to">not the flavor&apos;s</span>}
        {pool.types.length === 0 && <span className="text-muted-foreground">· no NodePool: every row at 0</span>}
      </p>
      {pool.types.map((type) => (
        <div key={type.nodeType} className="pl-3" data-testid={`${testId}-type-${type.nodeType}`}>
          <p className="text-[11px] text-muted-foreground">
            Node type <span className="font-mono text-foreground">{type.nodeType}</span>
          </p>
          <ul className="divide-y divide-border/50">
            {type.rows.map((row) => (
              <Row key={`${row.infraEnv}-${row.zone ?? ""}-${row.index ?? "new"}`} pool={pool} row={row} actions={actions} testId={`${testId}-row-${row.name}`} />
            ))}
          </ul>
        </div>
      ))}
      {pool.source === null && (
        <p className="text-muted-foreground">No NodePool of it to copy its configuration from: add the first in the file below.</p>
      )}
      <AddType pool={pool} actions={actions} testId={testId} />
      {pool.differing.length > 0 && (
        <p className="flex items-start gap-1.5 text-status-warning-fg" role="status">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            {pool.differing.join(", ")} {pool.differing.length === 1 ? "has" : "have"} another configuration than the first
            NodePool&apos;s: a logical nodepool&apos;s NodePools share one.
          </span>
        </p>
      )}
    </li>
  );
}
