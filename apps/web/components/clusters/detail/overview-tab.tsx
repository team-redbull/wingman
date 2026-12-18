"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { LiveStatusCard } from "@/components/clusters/live-status-card";
import { UpgradeAction } from "@/components/clusters/upgrade/upgrade-action";
import { UpgradePanel } from "@/components/clusters/upgrade/upgrade-panel";
import { ClusterInfoCard, HostedClusterCard, SpecCard } from "@/components/clusters/cluster-facts";
import { NodePoolsCard } from "@/components/clusters/nodepools-card";
import { FileProblems, KvZoneNotice, NamingNotice } from "@/components/clusters/cluster-notices";
import type { ClusterPageState } from "./use-cluster-page";

/** The Overview tab: the file's problems and notices, the upgrade, the facts, live status, nodepools and flavor. */
export function OverviewTab({ name, page }: { name: string; page: ClusterPageState }) {
  const { cluster, isLoading, isAdmin, where, setActiveTab } = page;
  const { data: liveStatus, isLoading: liveStatusLoading, error: liveStatusError } = page.liveStatus;
  const statusOn = liveStatus !== null && liveStatus !== undefined;

  if (isLoading || !cluster) {
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-40 w-full rounded-xl" />)}
      </div>
    );
  }
  return (
    <>
      <FileProblems problems={cluster.problems} />
      <NamingNotice cluster={cluster} />
      <KvZoneNotice cluster={cluster} />
      <UpgradePanel name={name} where={where} isAdmin={isAdmin} onOpenNodesTab={isAdmin ? () => setActiveTab("nodepools") : undefined} />
      <div className="grid gap-4 sm:grid-cols-2">
        <ClusterInfoCard cluster={cluster} mastertagAction={<UpgradeAction name={name} where={where} isAdmin={isAdmin} />} />
        <HostedClusterCard cluster={cluster} where={where} />
      </div>
      {/* Only when the deployment reads HostedClusters from the hubs; then its nodepools, then its flavor */}
      {liveStatusError ? (
        <div data-testid="live-status-error">
          <ProblemList error={liveStatusError} title={isAdmin ? "Live status could not be read from the MCE hub" : "Live status could not be read"} />
        </div>
      ) : (liveStatusLoading || statusOn) && (
        <LiveStatusCard status={liveStatus ?? undefined} isLoading={liveStatusLoading} />
      )}
      {cluster.values && (
        <NodePoolsCard
          values={cluster.values}
          flavor={cluster.metadata.spec_name}
          nodes={isAdmin ? {
            name,
            where,
            clusterName: cluster.hosted_cluster.cluster_name,
            onOpenNodesTab: () => setActiveTab("nodepools"),
          } : undefined}
        />
      )}
      <SpecCard cluster={cluster} />
    </>
  );
}
