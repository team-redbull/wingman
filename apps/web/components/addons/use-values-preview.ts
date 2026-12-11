"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useDebounced } from "@/hooks/use-debounced";
import { day2Api, day2Keys } from "@/lib/api/day2";
import { sameValues, stableStringify, type Values } from "@/lib/values";
import type { MergePreviewBody, ValuesPreview } from "@/types/day2";

/**
 * The service's preview of a chart on a destination with `draft` as the
 * file the edit writes. The merge is the service's (Helm's, null deletes a
 * key), never redone here: an unedited draft reads the stored preview, an
 * edited one asks `merge-preview`, a few hundred milliseconds after typing stops.
 */
export function useValuesPreview({
  clusterId,
  team,
  chart,
  version,
  draft,
  baseline,
  enabled = true,
}: {
  clusterId: string;
  team: string;
  chart: string;
  /** Another chart revision to preview; the inherited one when absent. */
  version?: string;
  draft: Values;
  /** The file's current content: a draft equal to it is not an edit. */
  baseline: Values;
  enabled?: boolean;
}) {
  const debounced = useDebounced(draft, 300);
  const edited = !sameValues(debounced, baseline);
  const query = useQuery<ValuesPreview>({
    queryKey: day2Keys.destinations.valuesPreview(clusterId, team, chart, version ?? "", edited ? stableStringify(debounced) : null),
    queryFn: () => {
      if (!edited) return day2Api.destinations.valuesPreview(clusterId, team, chart, version);
      const body: MergePreviewBody = { team, addon: chart, cluster: clusterId, version, override_values: debounced };
      return day2Api.destinations.mergePreview(body);
    },
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  return {
    ...query,
    /** True while the shown preview is for an older draft. */
    stale: query.isPlaceholderData || !sameValues(draft, debounced),
  };
}
