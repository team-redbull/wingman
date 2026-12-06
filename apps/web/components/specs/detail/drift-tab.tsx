"use client";

import Link from "next/link";
import { Server, CheckCircle2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState, EmptyStateLink } from "@/components/common/empty-state";
import { FlavorStateBadge, FlavorStateLegend } from "@/components/clusters/drift-badge";
import { clusterHref, placeOf } from "@/lib/clusters";
import { DISPLAY_ORDER, flavorDisplayState } from "@/lib/flavor-state";
import { plural } from "@/lib/utils";
import type { SpecDrift } from "@/types";

export interface DriftTabProps {
  driftResults: SpecDrift[] | undefined;
  driftLoading: boolean;
  driftError: Error | null;
  isAdmin: boolean;
  importAction: React.ReactNode;
}

export function DriftTab({ driftResults, driftLoading, driftError, isAdmin, importAction }: DriftTabProps) {
  // By what each row shows: drift against the cluster's own version, then its update (ADR-0044)
  const driftCounts = DISPLAY_ORDER
    .map((state) => ({ state, count: driftResults?.filter((r) => flavorDisplayState(r) === state).length ?? 0 }))
    .filter((c) => c.count > 0);
  const allInSync = (driftResults?.length ?? 0) > 0 && driftResults!.every((r) => flavorDisplayState(r) === "in_sync");
  const anyDrifted = driftResults?.some((r) => r.state === "drifted") ?? false;
  const anyUpdate = driftResults?.some((r) => r.state === "in_sync" && r.update) ?? false;

  return (
    <div className="space-y-4">
      {driftLoading ? (
        <>
          {/* The summary bar, then one row per cluster */}
          <div className="bg-card rounded-xl border shadow-sm px-5 py-4 flex flex-wrap items-center gap-x-4 gap-y-2">
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
          <div className="bg-card rounded-xl border shadow-sm divide-y divide-border overflow-hidden">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex items-start gap-3 px-5 py-3.5">
                <Skeleton className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-64 max-w-full" />
                </div>
                <Skeleton className="h-5 w-16 rounded-full shrink-0" />
              </div>
            ))}
          </div>
        </>
      ) : driftError ? (
        <ProblemList error={driftError} title="Could not compute drift for this flavor's clusters." />
      ) : driftResults?.length === 0 ? (
        <EmptyState
          icon={Server}
          title="No clusters follow this flavor"
          description="There is nothing to drift until a cluster is created from it or added to it."
          action={isAdmin && (
            <>
              <EmptyStateLink href="/clusters/new">New cluster</EmptyStateLink>
              {importAction}
            </>
          )}
          bordered
          data-testid="spec-drift-empty"
        />
      ) : (
        <>
          <div className="bg-card rounded-xl border shadow-sm px-5 py-4 space-y-2" data-testid="spec-drift-summary">
            {allInSync ? (
              <p className="flex items-center gap-2 text-sm font-medium text-status-ready-fg">
                <CheckCircle2 className="h-4 w-4" />
                {driftResults!.length === 1
                  ? "The cluster matches the flavor, at the newest version"
                  : `All ${driftResults!.length} clusters match the flavor, at the newest version`}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <p className="text-sm font-medium">{plural(driftResults!.length, "cluster")}</p>
                {driftCounts.map(({ state, count }) => (
                  <span key={state} data-testid={`spec-drift-count-${state}`} className="inline-flex items-center gap-1.5 text-sm">
                    <FlavorStateLegend state={state} />
                    <span className="tabular-nums font-medium">{count}</span>
                  </span>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Each cluster is compared with the version of the flavor it is on.
              {anyDrifted && (
                <> A cluster has drifted when a value that version locks differs in its file, or an add-on it lists
                  is missing: open it to see what differs and sync it.</>
              )}
              {anyUpdate && (
                <> A newer version is an update, not drift: it reaches each cluster through its own merge request
                  (the Clusters tab shows the rollout).</>
              )}
            </p>
          </div>
          <div className="bg-card rounded-xl border shadow-sm divide-y divide-border overflow-hidden">
            {[...driftResults!]
              .sort((a, b) =>
                DISPLAY_ORDER.indexOf(flavorDisplayState(a)) - DISPLAY_ORDER.indexOf(flavorDisplayState(b)) || a.cluster.localeCompare(b.cluster)
              )
              .map((r) => (
                <div key={`${r.site}/${r.mce}/${r.cluster}`} data-testid={`spec-drift-${r.cluster}`} className="flex items-start gap-3 px-5 py-3.5">
                  <Server className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <Link
                      href={clusterHref({ name: r.cluster, site: r.site, mce: r.mce })}
                      className="text-sm font-semibold hover:text-primary transition-colors break-all"
                    >
                      {r.cluster}
                    </Link>
                    <p className="text-xs text-muted-foreground mt-0.5 break-all">
                      {placeOf(r)}
                      {r.spec_version && <> · compared with v{r.spec_version}, the version it is on</>}
                    </p>
                    {r.state === "unknown" && r.error && (
                      <p className="text-xs text-status-deleting-fg mt-1 break-words">{r.error}</p>
                    )}
                  </div>
                  <FlavorStateBadge row={r} className="shrink-0" />
                </div>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
