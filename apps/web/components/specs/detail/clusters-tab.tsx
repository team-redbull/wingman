"use client";

import Link from "next/link";
import { Server, ExternalLink } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState } from "@/components/common/empty-state";
import { FlavorStateBadge } from "@/components/clusters/drift-badge";
import { RolloutPanel } from "@/components/specs/rollout-panel";
import { clusterHref, placeOf } from "@/lib/clusters";
import { useShownNetwork } from "@/stores/network-store";
import type { SpecCluster } from "@/types";
import type { Read } from "./model";

const COLUMNS = ["Cluster", "Site / MCE", "Drift"];
const HEADING = "text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide";

function LoadingRows() {
  return Array.from({ length: 3 }).map((_, i) => (
    <tr key={i}>
      {COLUMNS.map((column) => (
        <td key={column} className="px-4 py-3"><Skeleton className="h-4 w-full" /></td>
      ))}
    </tr>
  ));
}

function ClusterRow({ cluster }: { cluster: SpecCluster }) {
  return (
    <tr data-testid={`spec-cluster-${cluster.name}`} className="hover:bg-primary/[0.03] transition-colors">
      <td className="px-4 py-3">
        <Link
          href={clusterHref(cluster)}
          className="font-semibold hover:text-primary transition-colors inline-flex items-center gap-1 break-all"
        >
          {cluster.name}
          <ExternalLink className="h-3 w-3 text-muted-foreground shrink-0" />
        </Link>
      </td>
      <td className="px-4 py-3 text-muted-foreground break-all">{placeOf(cluster)}</td>
      <td className="px-4 py-3">
        <FlavorStateBadge row={cluster} />
      </td>
    </tr>
  );
}

export interface ClustersTabProps {
  specName: string;
  clusters: Read<SpecCluster[]>;
  /** What an empty list offers (an admin's FollowActions). */
  emptyAction: React.ReactNode;
}

/** The newest version's rollout, then each cluster that follows the flavor with its drift. */
export function ClustersTab({ specName, clusters, emptyAction }: ClustersTabProps) {
  // Another network's rollouts are its own (ADR-0081): its copy shows the clusters alone
  const remote = useShownNetwork() !== null;
  return (
    <>
      {!remote && <RolloutPanel flavor={specName} />}
      {clusters.error ? (
        <ProblemList error={clusters.error} title="The clusters following this flavor could not be loaded" />
      ) : (
        <div className="bg-card rounded-xl border shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/30">
                {COLUMNS.map((column) => <th key={column} className={HEADING}>{column}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {clusters.isLoading ? (
                <LoadingRows />
              ) : clusters.data?.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length}>
                    <EmptyState
                      icon={Server}
                      title="No clusters follow this flavor yet"
                      description="A cluster created from this flavor, or an existing one added to it, is listed here with its drift state."
                      action={emptyAction}
                      data-testid="spec-clusters-empty"
                    />
                  </td>
                </tr>
              ) : (
                clusters.data?.map((c) => <ClusterRow key={`${c.site}/${c.mce}/${c.name}`} cluster={c} />)
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
