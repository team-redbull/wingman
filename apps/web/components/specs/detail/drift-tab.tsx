"use client";

import Link from "next/link";
import { Server, CheckCircle2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState } from "@/components/common/empty-state";
import { FlavorStateBadge, FlavorStateLegend } from "@/components/clusters/drift-badge";
import { clusterHref, placeOf } from "@/lib/clusters";
import { plural } from "@/lib/utils";
import type { SpecDrift } from "@/types";
import { driftSummary, sortedDrift, type Read } from "./model";

/** The summary bar, then one row per cluster. */
function DriftSkeleton() {
  return (
    <>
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
  );
}

/** How many clusters show each state (or that all match), and what drift and an update mean here. */
function Summary({ rows }: { rows: SpecDrift[] }) {
  const { counts, allInSync, anyDrifted, anyUpdate } = driftSummary(rows);
  return (
    <div className="bg-card rounded-xl border shadow-sm px-5 py-4 space-y-2" data-testid="spec-drift-summary">
      {allInSync ? (
        <p className="flex items-center gap-2 text-sm font-medium text-status-ready-fg">
          <CheckCircle2 className="h-4 w-4" />
          {rows.length === 1
            ? "The cluster matches the flavor, at the newest version"
            : `All ${rows.length} clusters match the flavor, at the newest version`}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-sm font-medium">{plural(rows.length, "cluster")}</p>
          {counts.map(({ state, count }) => (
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
  );
}

function DriftRow({ row }: { row: SpecDrift }) {
  return (
    <div data-testid={`spec-drift-${row.cluster}`} className="flex items-start gap-3 px-5 py-3.5">
      <Server className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <Link
          href={clusterHref({ name: row.cluster, site: row.site, mce: row.mce })}
          className="text-sm font-semibold hover:text-primary transition-colors break-all"
        >
          {row.cluster}
        </Link>
        <p className="text-xs text-muted-foreground mt-0.5 break-all">
          {placeOf(row)}
          {row.spec_version && <> · compared with v{row.spec_version}, the version it is on</>}
        </p>
        {row.state === "unknown" && row.error && (
          <p className="text-xs text-status-deleting-fg mt-1 break-words">{row.error}</p>
        )}
      </div>
      <FlavorStateBadge row={row} className="shrink-0" />
    </div>
  );
}

export interface DriftTabProps {
  drift: Read<SpecDrift[]>;
  /** What an empty list offers (an admin's FollowActions). */
  emptyAction: React.ReactNode;
}

/** Each following cluster against the version of the flavor it is on (ADR-0044). */
export function DriftTab({ drift: { data: rows, isLoading, error }, emptyAction }: DriftTabProps) {
  return (
    <div className="space-y-4">
      {isLoading ? (
        <DriftSkeleton />
      ) : error ? (
        <ProblemList error={error} title="Could not compute drift for this flavor's clusters." />
      ) : rows?.length === 0 ? (
        <EmptyState
          icon={Server}
          title="No clusters follow this flavor"
          description="There is nothing to drift until a cluster is created from it or added to it."
          action={emptyAction}
          bordered
          data-testid="spec-drift-empty"
        />
      ) : rows && (
        <>
          <Summary rows={rows} />
          <div className="bg-card rounded-xl border shadow-sm divide-y divide-border overflow-hidden">
            {sortedDrift(rows).map((r) => <DriftRow key={`${r.site}/${r.mce}/${r.cluster}`} row={r} />)}
          </div>
        </>
      )}
    </div>
  );
}
