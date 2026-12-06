"use client";

import Link from "next/link";
import { Server, ExternalLink } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState, EmptyStateLink } from "@/components/common/empty-state";
import { FlavorStateBadge } from "@/components/clusters/drift-badge";
import { RolloutPanel } from "@/components/specs/rollout-panel";
import { clusterHref, placeOf } from "@/lib/clusters";
import type { SpecCluster } from "@/types";

export interface ClustersTabProps {
  specName: string;
  clusters: SpecCluster[] | undefined;
  clustersLoading: boolean;
  clustersError: Error | null;
  isAdmin: boolean;
  importAction: React.ReactNode;
}

export function ClustersTab({ specName, clusters, clustersLoading, clustersError, isAdmin, importAction }: ClustersTabProps) {
  return (
    <>
      <RolloutPanel flavor={specName} />
      {clustersError && (
        <ProblemList error={clustersError} title="The clusters following this flavor could not be loaded" />
      )}
      {!clustersError && (
        <div className="bg-card rounded-xl border shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/30">
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Cluster</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Site / MCE</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Drift</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {clustersLoading
                ? Array.from({ length: 3 }).map((_, i) => (
                    <tr key={i}>{Array.from({ length: 3 }).map((_, j) => (
                      <td key={j} className="px-4 py-3"><Skeleton className="h-4 w-full" /></td>
                    ))}</tr>
                  ))
                : clusters?.length === 0 ? (
                    <tr>
                      <td colSpan={3}>
                        <EmptyState
                          icon={Server}
                          title="No clusters follow this flavor yet"
                          description="A cluster created from this flavor, or an existing one added to it, is listed here with its drift state."
                          action={isAdmin && (
                            <>
                              <EmptyStateLink href="/clusters/new">New cluster</EmptyStateLink>
                              {importAction}
                            </>
                          )}
                          data-testid="spec-clusters-empty"
                        />
                      </td>
                    </tr>
                  )
                : clusters?.map((c) => (
                    <tr key={`${c.site}/${c.mce}/${c.name}`} data-testid={`spec-cluster-${c.name}`} className="hover:bg-primary/[0.03] transition-colors">
                      <td className="px-4 py-3">
                        <Link
                          href={clusterHref(c)}
                          className="font-semibold hover:text-primary transition-colors inline-flex items-center gap-1 break-all"
                        >
                          {c.name}
                          <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground break-all">{placeOf(c)}</td>
                      <td className="px-4 py-3">
                        <FlavorStateBadge row={c} />
                      </td>
                    </tr>
                  ))
              }
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
