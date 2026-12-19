"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useFrozen } from "@/components/freezes/use-freezes";
import { NAV_PAGES } from "@/components/layout/sidebar-nav";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { useCatalog } from "@/lib/api/day2/use-catalog";
import { searchItems, type SearchItem } from "@/lib/command-search/items";
import { frozenHint, PLATFORM } from "@/lib/freezes";
import type { ClusterStatus, Mce, MRDetail, SpecEntry } from "@/types";

/** The items, whether a read is still on its way, and the reads that failed (the palette says so in a line). */
export interface SearchReads {
  items: SearchItem[];
  loading: boolean;
  failed: string[];
}

const approvalsRead = (service: "day1" | "day2") => ({
  queryKey: day1Keys.approvals.list(service),
  queryFn: () => day1Api.approvals.list(service),
  staleTime: 60_000,
});

/**
 * Search's items (ADR-0080), from the pages' own reads under their own keys
 * and `staleTime`s: the palette asks for nothing a page already holds, and
 * what it reads is there when the page opens. Called by the open palette
 * only, so nothing is read until it opens; the MCEs for an admin only (day1
 * refuses anyone else's).
 */
export function useSearchItems(admin: boolean): SearchReads {
  const clusters = useQuery<ClusterStatus[]>({ queryKey: day1Keys.clusters.all, queryFn: day1Api.clusters.list, staleTime: 30_000 });
  const specs = useQuery<SpecEntry[]>({ queryKey: day1Keys.specs.all, queryFn: day1Api.specs.list });
  const addons = useCatalog();
  const day1Mrs = useQuery<MRDetail[]>(approvalsRead("day1"));
  const day2Mrs = useQuery<MRDetail[]>(approvalsRead("day2"));
  const mces = useQuery<Mce[]>({ queryKey: day1Keys.fleet.allMces, queryFn: day1Api.fleet.allMces, staleTime: 60_000, enabled: admin });
  const freeze = useFrozen(PLATFORM);
  const frozen = freeze ? frozenHint(freeze) : null;

  const items = useMemo(
    () =>
      searchItems({
        admin,
        clusters: clusters.data,
        specs: specs.data,
        addons: addons.data,
        approvals: [...(day1Mrs.data ?? []), ...(day2Mrs.data ?? [])],
        mces: mces.data,
        pages: NAV_PAGES,
        frozen,
      }),
    [admin, clusters.data, specs.data, addons.data, day1Mrs.data, day2Mrs.data, mces.data, frozen]
  );

  const reads = [
    { name: "clusters", read: clusters },
    { name: "flavors", read: specs },
    { name: "add-ons", read: addons },
    { name: "pending MRs", read: day1Mrs },
    { name: "pending MRs", read: day2Mrs },
    ...(admin ? [{ name: "MCEs", read: mces }] : []),
  ];
  return {
    items,
    loading: reads.some(({ read }) => read.isLoading),
    failed: [...new Set(reads.filter(({ read }) => read.isError).map(({ name }) => name))],
  };
}
