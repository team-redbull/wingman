"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { day2Api, day2Keys } from "@/lib/api/day2";
import { useCatalog } from "@/lib/api/day2/use-catalog";
import { isDestinationId, teamAccess } from "@/lib/day2";
import { clusterHref } from "@/lib/clusters";
import { useMounted } from "@/hooks/use-mounted";
import { useIsAdmin } from "@/stores/auth-store";
import { useShownNetwork } from "@/stores/network-store";
import { chartKey } from "@/components/addons/bulk-install";
import { useTeams } from "@/components/addons/team-access";
import type { InstallChoice } from "@/components/addons/available-chart-card";
import type { OpenedChanges } from "@/components/addons/change-result";
import type { DestinationRef } from "@/components/addons/installed-chart/installed-chart-card";
import type { CatalogEntry, Destination, DestinationCharts, GitLabInfo } from "@/types/day2";
import { homeOf, retryUnlessRefused } from "./model";
import { useFlavorRemoveBlock } from "./use-flavor-addons";

/**
 * A destination's charts page's state: its charts and facts, the catalog,
 * the teams' write access, what an admin may write, the charts selected for
 * a bulk install and what the last write opened.
 */
export function useDestinationCharts(key: string) {
  const searchParams = useSearchParams();
  // Another network's copy (ADR-0081): its installed charts only, read as a viewer reads them, nothing to write
  const remote = useShownNetwork() !== null;
  const isAdmin = useIsAdmin() && !remote;
  // An admin's link may narrow a bare name by its MCE; a viewer's page never sends one (ADR-0068)
  const mce = (isAdmin && searchParams.get("mce")) || undefined;
  // The cache providers.tsx restores can land before this Suspense boundary hydrates: until mounted,
  // the reads are drawn as the server drew them (nothing read yet), so the first render is the server's.
  const mounted = useMounted();

  const [opened, setOpened] = useState<OpenedChanges | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [choices, setChoices] = useState<Record<string, InstallChoice>>({});
  const [bulkOpen, setBulkOpen] = useState(false);

  // Both resolve a bare name; asked together so neither waits for the other.
  const charts = useQuery<DestinationCharts>({
    queryKey: day2Keys.destinations.charts(key, mce),
    queryFn: () => day2Api.destinations.charts(key, mce),
    staleTime: 30_000,
    retry: retryUnlessRefused,
  });
  const destination = useQuery<Destination>({
    queryKey: day2Keys.destinations.one(key, mce),
    queryFn: () => day2Api.destinations.one(key, mce),
    staleTime: 60_000,
    retry: retryUnlessRefused,
  });
  const catalog = useCatalog();
  const teams = useTeams();
  const gitlabInfo = useQuery<GitLabInfo>({
    queryKey: day2Keys.catalog.gitlabInfo,
    queryFn: () => day2Api.catalog.gitlabInfo(),
    staleTime: 300_000,
  });
  // An ambiguous bare name: the candidates come with the 422, or from the destination list.
  const ambiguous = Boolean(charts.error) && !isDestinationId(key);
  const all = useQuery<Destination[]>({
    queryKey: day2Keys.destinations.list,
    queryFn: () => day2Api.destinations.list(),
    enabled: ambiguous,
    staleTime: 60_000,
  });

  const data = mounted ? charts.data : undefined;
  const dest = mounted ? destination.data : undefined;
  const groupUrl = mounted ? gitlabInfo.data?.sigs_group_url : undefined;
  const installed = data?.installed ?? [];
  const installedKeys = new Set(installed.map(chartKey));
  const available = (catalog.data ?? []).filter((e) => !installedKeys.has(chartKey(e)));
  const excludedKeys = new Set((data?.excluded ?? []).map(chartKey));
  // The service refuses writes to a destination whose env it cannot place (rule env-unknown).
  const writable = Boolean(data) && (data?.kind === "hub" || Boolean(data?.env));
  const canWrite = isAdmin && writable;
  // Fail closed (ADR-0053): no writes until the teams list says so.
  const accessOf = (team: string) => teamAccess(teams.data, team);
  // The reason beside a team's heading, once the list has answered (no flash while it loads).
  const reasonOf = (team: string) => (canWrite && !teams.isPending ? accessOf(team).reason : null);
  // A flavor's add-ons stay on its clusters (ADR-0075): why each chart may not be removed
  const removeBlockOf = useFlavorRemoveBlock({ data, dest, canWrite, mounted });
  const ref: DestinationRef | null = data ? { id: data.id, name: data.cluster, kind: data.kind } : null;
  const selectable = available.filter((e) => accessOf(e.team).writable);
  const selectedEntries = available.filter((e) => selected.has(chartKey(e)));
  const isFetching = !mounted || charts.isFetching || catalog.isFetching;

  const home = homeOf(data?.kind ?? dest?.kind, key);
  const backHref =
    data?.kind === "hosted" && dest?.in_day1 !== false
      ? clusterHref({ name: data.cluster, site: data.site, mce: data.mce })
      : home.href;

  function showOpened(changes: OpenedChanges) {
    setOpened(changes);
    void charts.refetch();
  }

  function toggle(entry: CatalogEntry, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(chartKey(entry));
      else next.delete(chartKey(entry));
      return next;
    });
  }

  function clearSelection() {
    setSelected(new Set());
    setChoices({});
  }

  return {
    key, mce, isAdmin, remote, charts, catalog, all, data, dest, groupUrl, installed, available, excludedKeys, writable, canWrite,
    ref, selectable, selectedEntries, isFetching, home, backHref, accessOf, reasonOf, removeBlockOf,
    opened, setOpened, showOpened, selected, setSelected, toggle, clearSelection, choices, setChoices, bulkOpen, setBulkOpen,
  };
}

export type DestinationChartsState = ReturnType<typeof useDestinationCharts>;
