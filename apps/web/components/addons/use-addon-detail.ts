"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { day2Api, day2Keys } from "@/lib/day2";
import type { AddonDetail } from "@/types/day2";

/**
 * One add-on of a team, `GET /api/day2/teams/{team}/addons/{addon}`: the
 * add-on's page reads it, and Edit add-on for its pins wherever it opens, from
 * the same cache.
 */
export function useAddonDetail(team: string, name: string): UseQueryResult<AddonDetail> {
  return useQuery<AddonDetail>({
    queryKey: day2Keys.addonDetail(team, name),
    queryFn: () => api.get<AddonDetail>(day2Api.addonDetail(team, name)),
    staleTime: 30_000,
  });
}
