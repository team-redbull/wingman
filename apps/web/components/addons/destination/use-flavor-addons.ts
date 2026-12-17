"use client";

import { useQuery } from "@tanstack/react-query";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { clusterQuery } from "@/lib/clusters";
import type { FlavorAddons } from "@/types";
import type { Destination, DestinationCharts, InstalledChart } from "@/types/day2";
import { flavorRemoveBlock } from "./model";

/**
 * What a hosted cluster's flavor lists stays on it (ADR-0075, point 9): day1's
 * answer for the destination, read for an admin who could remove, and why each
 * chart may not be removed (`null`: it may). A failed read blocks nothing here:
 * day2 asks day1 again when a removal is sent, and refuses when it cannot tell.
 */
export function useFlavorRemoveBlock({
  data,
  dest,
  canWrite,
  mounted,
}: {
  data: DestinationCharts | undefined;
  dest: Destination | undefined;
  canWrite: boolean;
  mounted: boolean;
}): (chart: InstalledChart) => string | null {
  const hosted = data?.kind === "hosted" && dest?.in_day1 !== false ? data : null;
  const name = hosted?.cluster ?? "";
  const where = hosted ? clusterQuery(hosted.site, hosted.mce) : "";
  const flavorAddons = useQuery<FlavorAddons>({
    queryKey: day1Keys.clusters.flavorAddons(name),
    queryFn: () => day1Api.clusters.flavorAddons(name, where),
    enabled: canWrite && hosted !== null,
    staleTime: 30_000,
  });
  const answer = mounted && hosted ? flavorAddons.data : undefined;
  return (chart) => flavorRemoveBlock(answer, chart);
}
