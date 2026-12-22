"use client";

import { Info, Layers, RefreshCw, RotateCcw, TriangleAlert } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/common/empty-state";
import { ProblemList } from "@/components/common/problem-list";
import { NodePoolCard, UnassignedServers } from "@/components/clusters/node-pools";
import type { NodeBoard } from "@/components/clusters/node-board";
import { ScalePanel } from "@/components/clusters/scale/scale-panel";
import { CardScaleBelow, CardScaleControl } from "@/components/clusters/scale/scale-pool";
import { liveCardsOf } from "@/lib/scale/model";
import { cn } from "@/lib/utils";
import { useShownNetwork } from "@/stores/network-store";
import type { ClusterNodes as Nodes } from "@/types";

const NONE: ReadonlySet<string> = new Set();

function NodesSkeleton() {
  return (
    <div role="status" aria-label="Reading the nodes" className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="flex items-start justify-between gap-6 px-4 pb-3 pt-3.5">
        <div className="space-y-2">
          <Skeleton className="h-4 w-64" />
          <Skeleton className="h-3 w-40" />
        </div>
        <Skeleton className="h-5 w-20" />
      </div>
      <div className="divide-y border-t">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3.5">
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-72 max-w-[60%]" />
              <Skeleton className="h-3 w-48 max-w-[40%]" />
            </div>
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="hidden h-5 w-16 rounded-full sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** What is unknown or unavailable on this read: said once, above the pools. */
function Notes({ data }: { data: Nodes }) {
  const unavailable = !data.uninstall.available;
  if (!data.server_scan_error && !data.runs_error && !unavailable) return null;
  return (
    <div className="space-y-1.5">
      {data.server_scan_error && (
        <p data-testid="nodes-server-scan-error" className="flex items-start gap-1.5 text-xs text-status-warning-fg">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="break-words">
            server-scan could not be read, so server links and health are unavailable ({data.server_scan_error}).
          </span>
        </p>
      )}
      {data.runs_error && (
        <p data-testid="nodes-runs-error" className="flex items-start gap-1.5 text-xs text-status-warning-fg">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="break-words">
            Uninstall runs could not be read, so whether any is running is unknown ({data.runs_error}).
          </span>
        </p>
      )}
      {unavailable && (
        <p data-testid="nodes-uninstall-unavailable" className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="break-words">
            Uninstall is not available here{data.uninstall.detail ? `: ${data.uninstall.detail}` : "."}
          </span>
        </p>
      )}
    </div>
  );
}

/** A failed nodes read, with its Retry. */
function Failure({ board }: { board: NodeBoard }) {
  if (!board.error) return null;
  return (
    <div className="space-y-2" data-testid="cluster-nodes-error">
      <ProblemList error={board.error} title="The nodes could not be read" />
      <button type="button" onClick={() => board.refetch()} disabled={board.isFetching} className={buttonVariants({ variant: "outline", size: "sm" })}>
        <RotateCcw className={cn("h-3.5 w-3.5", board.isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden />
        Retry
      </button>
    </div>
  );
}

/**
 * The Nodepools tab's NodePools that no logical nodepool shows (ADR-0078; an
 * older cluster's are read as before, ADR-0075 point 8), as the Nodes tab
 * showed them (the API note's §1): one card per NodePool, as the MCE reports
 * it, with server-scan's link and health for each server, then the servers
 * server-scan places in the cluster that no Machine has. An admin starts the
 * platform's `uninstall-server-from-hc` workflow on a server from here (§2).
 * Above them, the NodePool sizes from the day1 file and Scale (ADR-0062):
 * each card scales its own NodePool, and without cards (live status off, the
 * MCE unread) the sizes' rows do, so Scale needs no live status.
 *
 * `skip`: the NodePools the logical nodepools' zones show, left out here;
 * with any, the cluster's run shows on its zone's card (`showRun` off) and
 * nothing is said while nothing is left. A viewer gets the sizes only: day1
 * refuses a viewer's nodes (ADR-0038). Inside `ScaleTab`.
 */
export function ClusterNodes({ name, where, isAdmin, board, skip = NONE, showRun = true }: {
  name: string;
  /** `?site=&mce=`, as the cluster's other calls send it. */
  where: string;
  isAdmin: boolean;
  board: NodeBoard;
  skip?: ReadonlySet<string>;
  showRun?: boolean;
}) {
  const { read, isPending, isFetched, isFetching } = board;
  const network = useShownNetwork();
  const cards = liveCardsOf(read, isFetched);
  const live = isAdmin ? cards : "none";
  const scale = <ScalePanel name={name} where={where} live={live} skip={skip} showRun={showRun} />;
  if (!isAdmin) return scale;
  const logical = skip.size > 0;

  if (read?.off) {
    return (
      <div className="space-y-4">
        {scale}
        <p
          data-testid="cluster-nodes-off"
          title={read.detail}
          className="flex items-center gap-1.5 rounded-xl border border-dashed bg-card/40 px-4 py-3 text-xs text-muted-foreground"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {network ? `${network}'s copy has no nodes; its NodePools' live status is in Overview` : "Nodes need live status from the MCE (CLUSTER_STATUS_ENABLED)."}
        </p>
      </div>
    );
  }

  const data = read?.data;
  const pools = data?.node_pools.filter((p) => !skip.has(p.name)) ?? [];
  const unassigned = data?.unassigned ?? [];
  const machines = pools.reduce((n, p) => n + p.nodes.filter((x) => x.state !== "missing").length, 0);
  // With logical nodepools shown, this says something only about what they leave
  const heading = !logical || pools.length > 0 || unassigned.length > 0;

  return (
    <div className="space-y-4">
      {scale}
      <section aria-label={`Nodes of ${name}`} aria-busy={isPending && !board.error} data-testid="cluster-nodes" className="space-y-4">
        {heading && (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">{logical ? "Other NodePools" : "Nodes"}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground break-words">
                {data ? (
                  <>
                    {pools.length} NodePool{pools.length !== 1 ? "s" : ""} · {machines} Machine{machines !== 1 ? "s" : ""}, as the MCE reports them for{" "}
                    <span className="font-mono">{data.hosted_cluster}</span>; each server&apos;s name opens it in server-scan.
                  </>
                ) : (
                  "Each NodePool's Machines, as the MCE reports them, with the server behind each."
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => board.refetch()}
              disabled={isFetching}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "shrink-0 text-muted-foreground")}
              aria-label="Refresh nodes"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        )}

        <Failure board={board} />

        {!data ? (
          !board.error && !logical && <NodesSkeleton />
        ) : (
          <>
            <Notes data={data} />
            {data.node_pools.length === 0 && unassigned.length === 0 && !logical ? (
              <EmptyState
                icon={Layers}
                title="The MCE lists no NodePool for this cluster"
                description="NodePools show here once the MCE has them, with their Machines and servers."
                bordered
                data-testid="cluster-nodes-empty"
              />
            ) : (
              <>
                {pools.map((pool) => (
                  <NodePoolCard
                    key={pool.name}
                    pool={pool}
                    actions={board.actions}
                    scale={{ control: <CardScaleControl nodepool={pool.name} />, below: <CardScaleBelow nodepool={pool.name} /> }}
                  />
                ))}
                <UnassignedServers servers={unassigned} actions={board.actions} />
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
