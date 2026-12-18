"use client";

import { NodePoolCard, type NodeActions } from "@/components/clusters/node-pools";
import { ConfigLine } from "@/components/clusters/edit-nodepools/config-line";
import { configChips, poolLocks } from "@/components/clusters/edit-nodepools/config";
import type { Entry, PoolView, TypeView } from "@/components/clusters/edit-nodepools/model";
import { poolPolicy, type PoolPolicy } from "@/components/clusters/edit-nodepools/policy";
import type { EditFlavor } from "@/components/clusters/edit-nodepools/use-edit-nodepools";
import { PendingChange } from "@/components/clusters/scale/scale-pending";
import { ScaleRunCard } from "@/components/clusters/scale/scale-run-card";
import { useScaleTab } from "@/components/clusters/scale/scale-tab";
import { poolLabel } from "@/lib/logical-names";
import { zoneLabel } from "@/lib/node-types";
import type { FilePolicy } from "@/lib/nodepool-policy";
import { cn } from "@/lib/utils";
import type { NodePoolNodes, NodePoolStatus, ScaleRun } from "@/types";
import { healthOf } from "./model";
import { LiveZone } from "./live-zone";

/** What every card of the tab reads: the file, the hub's NodePools and their status, the open zones and the run. */
export interface LiveContext {
  entries: Entry[];
  policies: readonly FilePolicy[] | null;
  flavor: EditFlavor;
  /** Live status's NodePools by name; empty while it is off. */
  status: ReadonlyMap<string, NodePoolStatus>;
  /** The MCE's NodePools by name, an admin's (their nodes); empty for a viewer or while unread. */
  hub: ReadonlyMap<string, NodePoolNodes>;
  actions: NodeActions;
  open: ReadonlySet<string>;
  toggle: (nodepool: string) => void;
  /** The cluster's run, on the card of the NodePool it scales; `null` elsewhere. */
  run: ScaleRun | null;
  /** The NodePool the run scales now; `null` when none runs. */
  running: string | null;
}

const slug = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, "-");

/** `Scale-down fewest-pods`: the logical nodepool's policy, read-only here (Edit changes it). */
function PolicyNote({ policy }: { policy: PoolPolicy }) {
  if (policy === null || (policy !== "mixed" && policy.policy === null)) return null;
  return (
    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground" data-testid="nodepools-card-policy">
      Scale-down <span className="font-mono text-foreground/80">{policy === "mixed" ? "mixed" : policy.policy}</span>
    </span>
  );
}

/** One node type: its name, then its zones in blocks of one width; an open zone's nodes below them. */
function TypeRow({ type, ctx, testId, expandable }: { type: TypeView; ctx: LiveContext; testId: string; expandable: boolean }) {
  const opened = type.rows.filter((row) => ctx.open.has(row.name) && ctx.hub.has(row.name));
  return (
    <li className="space-y-2 px-2.5 py-2 sm:px-3" data-testid={`${testId}-type-${type.nodeType}`}>
      <div className="flex flex-col gap-x-4 gap-y-1.5 sm:flex-row sm:items-center">
        <span className="min-w-0 truncate font-mono text-xs font-medium sm:w-36 sm:shrink-0" title={type.nodeType}>
          {type.nodeType}
        </span>
        <ul className="flex flex-1 flex-wrap items-center gap-2" aria-label={`Node type ${type.nodeType}`}>
          {type.rows.map((row) => {
            const nodes = ctx.hub.has(row.name);
            return (
              <LiveZone
                key={row.name || `${row.infraEnv}-${row.index}`}
                row={row}
                health={healthOf(ctx.status.get(row.name))}
                running={ctx.running === row.name}
                expand={
                  nodes
                    ? { open: ctx.open.has(row.name), toggle: () => ctx.toggle(row.name), controls: `zone-nodes-${slug(row.name)}` }
                    : expandable
                      ? "slot"
                      : null
                }
                testId={`${testId}-zone-${row.name}`}
              />
            );
          })}
        </ul>
      </div>
      {opened.map((row) => (
        <div key={row.name} id={`zone-nodes-${slug(row.name)}`} data-testid={`${testId}-nodes-${row.name}`}>
          <NodePoolCard pool={ctx.hub.get(row.name)!} actions={ctx.actions} />
        </div>
      ))}
    </li>
  );
}

const members = (pool: PoolView): number[] => pool.types.flatMap((t) => t.rows.flatMap((r) => (r.index === null ? [] : [r.index])));
const rowsOf = (pool: PoolView) => pool.types.flatMap((t) => t.rows);

/**
 * One logical nodepool as it is now (ADR-0078): its name, its nodes (ready,
 * once live status reads every zone), its one configuration and scale-down
 * policy (read-only: Edit changes them), and a row per node type with its
 * zones. Under them, Scale's change of one of its zones, waiting for Scale up
 * or Scale down, and the cluster's run while it scales one of them.
 */
export function LiveCard({ pool, ctx }: { pool: PoolView; ctx: LiveContext }) {
  const tab = useScaleTab();
  const testId = `nodepools-card-${pool.name || "-"}`;
  const name = poolLabel(pool.name);
  const rows = rowsOf(pool);
  const nodes = rows.reduce((sum, r) => sum + (r.replicas ?? 0), 0);
  const statuses = rows.map((r) => ctx.status.get(r.name));
  const ready = statuses.every(Boolean) && rows.length > 0 ? statuses.reduce((sum, s) => sum + (s?.ready_replicas ?? 0), 0) : null;
  const locks = poolLocks(ctx.flavor.locks, pool.flavor ? (ctx.flavor.names ?? []).indexOf(pool.name) : -1);
  const source = pool.source === null ? undefined : ctx.entries[pool.source];
  const change = tab?.isAdmin ? tab.state.change : null;
  const pending = change ? pool.types.flatMap((t) => t.rows.map((r) => ({ type: t.nodeType, row: r }))).find((z) => z.row.name === change.nodepool) : undefined;
  const expandable = rows.some((r) => ctx.hub.has(r.name));
  return (
    <li className="overflow-hidden rounded-xl border bg-card text-xs shadow-sm" data-testid={testId}>
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
        <h3 className="min-w-0 truncate text-sm font-semibold">{name}</h3>
        {!pool.flavor && (
          <span className="rounded-full border px-1.5 text-[10px] text-muted-foreground" title="Not one of the flavor's nodepools">
            not the flavor&apos;s
          </span>
        )}
        <span
          className={cn("ml-auto shrink-0 text-xs text-muted-foreground tabular-nums", ready !== null && ready < nodes && "text-status-warning-fg")}
          data-testid={`${testId}-nodes`}
        >
          {ready !== null ? `${ready}/${nodes} ready` : `${nodes} ${nodes === 1 ? "node" : "nodes"}`}
        </span>
      </div>
      <ConfigLine
        chips={configChips(source, locks)}
        policy={null}
        onPolicy={() => undefined}
        policyLocked={false}
        flavor={ctx.flavor.name}
        name={name}
        testId={testId}
        aside={<PolicyNote policy={poolPolicy(ctx.policies, members(pool))} />}
      />
      {pool.types.length > 0 ? (
        <ul className="divide-y divide-border/60 border-t border-border/60">
          {pool.types.map((type) => (
            <TypeRow key={type.nodeType} type={type} ctx={ctx} testId={testId} expandable={expandable} />
          ))}
        </ul>
      ) : (
        <p className="border-t border-border/60 px-3 py-2 text-muted-foreground" data-testid={`${testId}-none`}>
          No NodePool: every zone at 0
        </p>
      )}
      {((tab && pending) || ctx.run) && (
        <div className="space-y-2.5 border-t border-border/60 p-2.5 sm:p-3">
          {tab && pending && (
            <PendingChange tab={tab} nodepool={pending.row.name} subject={`${pending.type} · ${zoneLabel(pending.row.zone, pending.row.infraEnv)}`} />
          )}
          {ctx.run && <ScaleRunCard run={ctx.run} />}
        </div>
      )}
    </li>
  );
}
