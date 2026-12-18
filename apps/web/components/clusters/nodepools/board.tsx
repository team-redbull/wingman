"use client";

import { useMemo, useState } from "react";
import { ProblemList } from "@/components/common/problem-list";
import { ClusterNodes } from "@/components/clusters/cluster-nodes";
import { KvClusterVms } from "@/components/clusters/kv-cluster-vms";
import { useNodeBoard } from "@/components/clusters/node-board";
import { entriesOf } from "@/components/clusters/edit-nodepools/model";
import { useFlavor } from "@/components/clusters/edit-nodepools/use-edit-nodepools";
import { ScaleRunCard } from "@/components/clusters/scale/scale-run-card";
import { BUSY_ID, ScaleTab, useScaleTab } from "@/components/clusters/scale/scale-tab";
import { load } from "@/lib/infra-envs";
import { filePolicies } from "@/lib/nodepool-policy";
import { useScaleOptions, useScaleRun } from "@/lib/scale/queries";
import { isRunning } from "@/lib/scale/model";
import type { ClusterLiveStatus, NodePoolNodes } from "@/types";
import { LiveCard, type LiveContext } from "./live-card";
import { livePools, poolOf, runNodepool, statusByName, zoneNames } from "./model";

/** What the board shows: the cluster, how it reads it, and who looks. */
interface BoardProps {
  name: string;
  /** `?site=&mce=`, as the cluster's other calls send it. */
  where: string;
  isAdmin: boolean;
  /** The cluster file as on main. */
  yaml: string;
  flavor: string | null;
  /** Live status: `null` while it is off, `undefined` while read. */
  status: ClusterLiveStatus | null | undefined;
  /** A KV cluster: the VMs it runs follow its NodePools (ADR-0074). */
  kv: boolean;
}

/** The cards and what is shown once above them, inside Scale's state. */
function Board({ name, where, isAdmin, yaml, flavor: specName, status, kv }: BoardProps) {
  const tab = useScaleTab();
  const flavor = useFlavor(specName);
  const entries = useMemo(() => entriesOf(load(yaml)), [yaml]);
  const policies = useMemo(() => filePolicies(yaml), [yaml]);
  const pools = useMemo(() => livePools(entries, flavor.names), [entries, flavor.names]);
  const skip = useMemo(() => zoneNames(pools), [pools]);
  const board = useNodeBoard(name, where, { isAdmin });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const runQuery = useScaleRun(name, where);
  const runRead = runQuery.data;
  const scaleOff = useScaleOptions(name, where).data?.state === "off";
  const run = runRead?.state === "run" ? runRead.run : null;
  const target = runNodepool(run, tab?.state.started ?? null);
  const onCard = poolOf(pools, target);

  const hub = useMemo(
    () => new Map<string, NodePoolNodes>(board.read && !board.read.off ? board.read.data.node_pools.map((p) => [p.name, p]) : []),
    [board.read]
  );
  const ctxOf = (pool: (typeof pools)[number]): LiveContext => ({
    entries,
    policies,
    flavor,
    status: statusByName(status?.node_pools),
    hub,
    actions: board.actions,
    open,
    toggle: (nodepool) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (next.has(nodepool)) next.delete(nodepool);
        else next.add(nodepool);
        return next;
      }),
    run: onCard === pool ? run : null,
    running: run && isRunning(run) ? target : null,
  });
  const logical = skip.size > 0;
  // The sizes the zones do not show stay in the NodePool sizes, which then say once why Scale waits
  const rest = tab?.options.nodepools.some((p) => p.name === null || !skip.has(p.name)) ?? false;

  return (
    <div className="space-y-3" data-testid="nodepools-board">
      {logical && !rest && isAdmin && tab?.busy && (
        <p id={BUSY_ID} data-testid="scale-busy-reason" className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {tab.busy}
        </p>
      )}
      {logical && runQuery.error && <ProblemList error={runQuery.error} title="The cluster's update-nodepool run could not be read" />}
      {logical && run && !onCard && <ScaleRunCard run={run} />}
      {pools.length > 0 && (
        <ul className="space-y-3" aria-label="Logical nodepools">
          {pools.map((pool) => (
            <LiveCard key={pool.name} pool={pool} ctx={ctxOf(pool)} />
          ))}
        </ul>
      )}
      <ClusterNodes name={name} where={where} isAdmin={isAdmin} board={board} skip={skip} showRun={!logical} />
      {/* A viewer's older cluster with Scale off has nothing else to show here */}
      {!isAdmin && scaleOff && pools.length === 0 && (
        <p className="rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground" data-testid="nodepools-none">
          Its NodePools are in the YAML view.
        </p>
      )}
      {kv && isAdmin && <KvClusterVms name={name} where={where} />}
      {board.dialog}
    </div>
  );
}

/**
 * The Nodepools tab as it is now (ADR-0078): a card per logical nodepool of
 * the cluster file, each zone a block with its size, its health (live
 * status) and, for an admin, Scale (ADR-0062) and its nodes; the NodePools no
 * logical nodepool shows as before (ADR-0075 point 8); a KV cluster's VMs.
 * Scale's one change and its waiting are shared by every zone and card.
 */
export function NodepoolsBoard(props: BoardProps) {
  return (
    <ScaleTab name={props.name} where={props.where} isAdmin={props.isAdmin}>
      <Board {...props} />
    </ScaleTab>
  );
}
