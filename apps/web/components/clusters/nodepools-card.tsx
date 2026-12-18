"use client";

import { Fragment, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PoolLiveState, PoolNodesInline } from "@/components/clusters/pool-nodes-inline";
import { nodepoolRows, rowText } from "@/components/clusters/nodepool-rows";
import { cardItems, isEmptyRow } from "@/components/clusters/nodepool-groups";
import { useFlavorNames } from "@/components/clusters/edit-nodepools/use-edit-nodepools";
import { placedLabel } from "@/lib/node-types";
import { useClusterNodes } from "@/lib/nodes";
import { showTuning as tuningText, tuningNames } from "@/lib/tuning-profiles";
import { cn } from "@/lib/utils";
import type { ClusterValues } from "@/types";

/** Where the Overview reads the nodes from; without it the card shows the file only. */
export interface NodePoolsNodes {
  /** The cluster file's name and the `?site=&mce=` query the page reads it with. */
  name: string;
  where: string;
  /** The chart's `clusterName`: a nodepool without a name is `<clusterName>-<infraEnv>` on the MCE. */
  clusterName: string;
  onOpenNodesTab: () => void;
}

/** The InfraEnvs a file's nodepool also draws from (ADR-0064); nothing when it draws from its own only. */
function AlsoDrawsFromLine({ names, testId }: { names: string[] | undefined; testId: string }) {
  if (!names || names.length === 0) return null;
  return (
    <p className="text-[11px] text-muted-foreground break-words" data-testid={testId} title="A new node takes the first free Agent of any of them">
      also draws from <span className="font-mono">{names.join(", ")}</span>
    </p>
  );
}

/** A logical nodepool's heading (ADR-0072, ADR-0075): its name and node type (or node type and suffix), and each zone's replicas. */
function GroupRow({ label, detail, testId, columns }: { label: string; detail: string; testId: string; columns: number }) {
  return (
    <tr className="bg-muted/10" data-testid={testId}>
      <td colSpan={columns} className="px-3 pt-2.5 pb-1">
        <span className="font-mono font-medium text-foreground">{label}</span>
        <span className="ml-2 text-muted-foreground">{detail}</span>
      </td>
    </tr>
  );
}

/** An empty NodePool (ADR-0075): 0 replicas and no node on the MCE; only such a one may be deleted, in Edit cluster. */
function EmptyBadge({ testId }: { testId: string }) {
  return (
    <span className="whitespace-nowrap rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground" title="0 replicas and no node: delete it in Edit cluster" data-testid={`${testId}-empty`}>
      empty · delete it in Edit cluster
    </span>
  );
}

/**
 * The cluster's nodepools: those its file lists, and those the MCE reports
 * that the file does not (they come from the site or MCE values the platform
 * layers under the file). Each opens to its nodes on the MCE.
 */
export function NodePoolsCard({ values, nodes, flavor = null }: { values: ClusterValues; nodes?: NodePoolsNodes; flavor?: string | null }) {
  const names = useFlavorNames(flavor);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // Read with the page: a nodepool from the site or MCE values is known only from the MCE.
  // The Nodepools tab shares the query, and day1 caches the MCE reads.
  const query = useClusterNodes(nodes?.name ?? "", nodes?.where ?? "", { enabled: Boolean(nodes) });
  const read = query.data;
  const pools = nodes && read && !read.off ? read.data.node_pools : [];
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const rows = nodepoolRows(values.nodepools, pools, nodes?.clusterName ?? null);
  // Tuning only when a nodepool sets it: a column of dashes says nothing
  const showTuning = values.nodepools.some((np) => tuningNames(np.tuning_config).length > 0);
  const columns = 3 + (nodes ? 1 : 0) + (showTuning ? 1 : 0);
  const liveKnown = Boolean(read && !read.off);
  // A logical nodepool's NodePools under a heading: by name and node type (ADR-0075), else by node type and suffix (ADR-0072)
  const items = cardItems(rows, values.nodepools, names);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm text-muted-foreground">Nodepools ({rows.length})</CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        {rows.length === 0 ? (
          <p className="text-muted-foreground italic">
            {nodes && query.isPending
              ? "Reading the NodePools from the MCE…"
              : "No nodepools in this file (they may come from the site or MCE values)."}
          </p>
        ) : (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b bg-muted/30 text-muted-foreground">
                  <th className="text-left font-medium px-3 py-2">Nodepool</th>
                  <th className="text-right font-medium px-3 py-2">Replicas</th>
                  {nodes && <th className="text-left font-medium px-3 py-2">Live</th>}
                  <th className="text-left font-medium px-3 py-2">Configs</th>
                  {showTuning && <th className="text-left font-medium px-3 py-2" title="Tuning profiles (ADR-0061): the CI injects their manifests">Tuning</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => {
                  if (item.kind === "head") return <GroupRow key={item.key} label={item.label} detail={item.detail} testId={item.testId} columns={columns} />;
                  const { row, grouped } = item;
                  const isOpen = open.has(row.key);
                  const panelId = `nodepool-nodes-${row.key}`;
                  const { label, infraEnv, poolName, replicas, testId } = rowText(row);
                  return (
                    <Fragment key={row.key}>
                      <tr
                        data-testid={testId}
                        // The whole row opens the nodes; the chevron button is the keyboard and screen-reader path
                        onClick={nodes ? (e) => { if (!(e.target as HTMLElement).closest("a,button")) toggle(row.key); } : undefined}
                        className={cn(
                          "align-middle transition-colors duration-100",
                          nodes && "cursor-pointer hover:bg-muted/30",
                          isOpen && "bg-muted/20"
                        )}
                      >
                        <td className={cn("px-3 py-2.5", grouped && "pl-7")}>
                          <div className="flex items-start gap-1.5">
                            {nodes && (
                              <button
                                type="button"
                                onClick={() => toggle(row.key)}
                                aria-expanded={isOpen}
                                aria-controls={panelId}
                                aria-label={`${isOpen ? "Hide" : "Show"} the nodes of ${label}`}
                                className="-ml-1 mt-px rounded p-0.5 text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                              >
                                <ChevronRight
                                  className={cn(
                                    "h-3.5 w-3.5 transition-transform duration-200 ease-out motion-reduce:transition-none",
                                    isOpen && "rotate-90"
                                  )}
                                  aria-hidden
                                />
                              </button>
                            )}
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span className="font-mono font-medium text-foreground whitespace-nowrap" title={infraEnv ?? undefined}>{infraEnv ? placedLabel(infraEnv) : "—"}</span>
                                {row.kind === "file" && nodes && isEmptyRow(row.np, row.pool, liveKnown) && <EmptyBadge testId={testId} />}
                                {row.kind === "mce" && (
                                  <span className="whitespace-nowrap rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground">
                                    from site or MCE values
                                  </span>
                                )}
                              </div>
                              {row.kind === "file" && <AlsoDrawsFromLine names={row.np.additional_infra_env_names} testId={`${testId}-infra-envs`} />}
                              {poolName && (
                                <p className="font-mono text-[11px] text-muted-foreground break-words xl:whitespace-nowrap" title="The NodePool's name on the MCE">
                                  {poolName}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                          {replicas}
                        </td>
                        {nodes && (
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <PoolLiveState
                              pool={row.pool}
                              loading={row.kind === "file" && query.isPending}
                              known={row.kind === "mce" || liveKnown}
                            />
                          </td>
                        )}
                        {row.kind === "file" ? (
                          <>
                            <td className="px-3 py-2.5">
                              {row.np.configs.length === 0 ? <span className="text-muted-foreground">—</span> : (
                                <div className="flex flex-wrap gap-1">
                                  {row.np.configs.map((c) => (
                                    <span key={c} className="rounded bg-muted px-1.5 py-0.5 font-mono whitespace-nowrap">{c}</span>
                                  ))}
                                </div>
                              )}
                            </td>
                            {showTuning && (
                              <td className="px-3 py-2.5 font-mono break-words">
                                {tuningNames(row.np.tuning_config).length > 0 ? tuningText(tuningNames(row.np.tuning_config)) : <span className="text-muted-foreground">—</span>}
                              </td>
                            )}
                          </>
                        ) : (
                          <td className="px-3 py-2.5 text-muted-foreground whitespace-nowrap" colSpan={showTuning ? 2 : 1}>
                            Not in this file
                          </td>
                        )}
                      </tr>
                      {nodes && isOpen && (
                        <tr id={panelId} className="bg-muted/20">
                          <td colSpan={columns} className="px-3 pb-3 pt-0">
                            <div className="animate-in fade-in-0 slide-in-from-top-1 duration-150 motion-reduce:animate-none">
                              <PoolNodesInline
                                read={read}
                                isPending={query.isPending}
                                error={query.error}
                                onRetry={() => void query.refetch()}
                                pool={row.pool}
                                poolName={row.kind === "file" ? row.poolName : row.pool.name}
                                onOpenNodesTab={nodes.onOpenNodesTab}
                              />
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
