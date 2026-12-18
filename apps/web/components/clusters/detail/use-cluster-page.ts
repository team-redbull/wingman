"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { day2Api, day2Keys } from "@/lib/api/day2";
import { catalogQuery } from "@/lib/api/day2/use-catalog";
import { clusterQuery } from "@/lib/clusters";
import { requestedTab, requestedView, type NodepoolsView } from "@/lib/cluster-tabs";
import { useClusterLiveStatus } from "@/lib/live-status";
import { useMounted } from "@/hooks/use-mounted";
import { useIsAdmin } from "@/stores/auth-store";
import type { CommitEntry } from "@/components/clusters/commit-list";
import type { ClusterDetail, ClusterDrift } from "@/types";

/**
 * What a cluster's page reads: its file, live status and drift, the tab
 * shown, both histories, and the day2 charts its add-ons page reads (and a
 * drift fix writes against), prefetched with the catalog.
 */
export function useClusterPage(name: string) {
  const searchParams = useSearchParams();
  const isAdmin = useIsAdmin();
  const queryClient = useQueryClient();
  // The server has no cache, and providers.tsx restores one from localStorage that can land before this
  // Suspense boundary hydrates (React hydrates it after the shell): until mounted, every read below is
  // drawn as the server drew it, loading, so the first render is the server's.
  const mounted = useMounted();

  // site/mce are optional (cluster names are unique) and an admin's: a viewer's cluster has no MCE and is
  // read by its name, so a viewer's page never sends one, even from an old link (ADR-0068).
  const linked = isAdmin ? clusterQuery(searchParams.get("site") ?? "", searchParams.get("mce")) : "";
  const detail = useQuery<ClusterDetail>({
    queryKey: day1Keys.clusters.detail(name),
    queryFn: () => day1Api.clusters.detail(name, linked),
    // The role is known once mounted (the persisted auth store): only then is it known what to send
    enabled: mounted,
    staleTime: 30_000,
    // Edits and deletes send this read's last_commit_id: re-read on every visit
    // (a cached or prefetched copy renders meanwhile), so a merge since is seen.
    refetchOnMount: "always",
    retry: (count, error) => !isApiError(error, 404) && !isApiError(error, 422) && count < 2,
  });
  const cluster = mounted ? detail.data : undefined;
  const isLoading = !mounted || detail.isLoading;

  const site = cluster?.site ?? searchParams.get("site") ?? "";
  // The detail's MCE once read (`null`, a viewer's); until then an admin's link's
  const mce = (cluster ? cluster.mce : isAdmin ? searchParams.get("mce") : null) ?? "";
  const where = clusterQuery(site, mce);

  // `null` is status off (501 FEATURE_DISABLED); any other failure is an error to show.
  const liveStatus = useClusterLiveStatus(name, mce || null, Boolean(cluster));

  const driftRead = useQuery<ClusterDrift>({
    queryKey: day1Keys.clusters.drift(name),
    queryFn: () => day1Api.clusters.drift(name, where),
    enabled: Boolean(cluster),
    // A sync or install merged by someone else changes it: ask again on every visit,
    // showing the last answer (from the stored cache, too) meanwhile. Not
    // refetchOnMount: the query is still disabled when the page mounts.
    staleTime: 0,
  });
  const drift = mounted ? driftRead.data : undefined;

  // The cluster's charts as day2 lists them (a bare name, narrowed by its MCE):
  // the entry its charts page reads, and what a drift fix writes against.
  const chartsQuery = useMemo(
    () => ({
      queryKey: day2Keys.destinations.charts(name, mce),
      queryFn: () => day2Api.destinations.charts(name, mce),
      staleTime: 30_000,
    }),
    [name, mce]
  );

  // Prefetch the charts page's data, once the cluster is read
  useEffect(() => {
    if (!cluster) return;
    queryClient.prefetchQuery(chartsQuery);
    queryClient.prefetchQuery(catalogQuery);
  }, [queryClient, chartsQuery, cluster]);

  // `?tab=drift` opens a tab; an old link's `?tab=nodes` or `?tab=yaml` opens Nodepools, YAML's on its YAML view (ADR-0078)
  const [activeTab, setActiveTab] = useState(() => requestedTab(searchParams.get("tab")));
  const [view, setView] = useState<NodepoolsView>(() => requestedView(searchParams.get("tab"), searchParams.get("view")));

  const day1History = useQuery<CommitEntry[]>({
    queryKey: day1Keys.clusters.history(name),
    queryFn: () => day1Api.clusters.history(name, where),
    enabled: Boolean(cluster) && activeTab === "history",
    staleTime: 60_000,
  });

  const day2History = useQuery<CommitEntry[]>({
    queryKey: day2Keys.destinations.history(name, mce),
    queryFn: () => day2Api.destinations.history(name, mce),
    enabled: Boolean(cluster) && activeTab === "history",
    staleTime: 60_000,
  });

  return {
    isAdmin, mounted, detail, cluster, isLoading, site, mce, where, liveStatus, driftRead, drift, chartsQuery,
    activeTab, setActiveTab, view, setView, day1History, day2History,
  };
}

export type ClusterPageState = ReturnType<typeof useClusterPage>;
