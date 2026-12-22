"use client";

/**
 * The new cluster's name: day1's suggestion until the person types one
 * (ADR-0040), and the naming convention's problems with it (ADR-0014).
 */

import { useQuery } from "@tanstack/react-query";
import { day1Api, day1Keys } from "@/lib/api/day1";
import type { NameSuggestion, SpecEntry } from "@/types";
import { chartClusterName } from "./form-values";
import { nameProblems } from "./naming";
import type { ClusterWhere } from "./use-cluster-where";
import type { McePlacement } from "./use-mce-placement";

export type ClusterName = ReturnType<typeof useClusterName>;

export function useClusterName(on: boolean, selectedSpec: SpecEntry | null, where: ClusterWhere, placed: McePlacement) {
  const { sitePrefix, siteChoice, site, mces, mcesLoading, mcesError, nameEdited, clusterName } = where;
  const { placedMce, selectedMce } = placed;

  // A free name from the flavor, the chosen site and the chosen MCE's env, with the next letter (ADR-0040)
  const suggestFor = on && selectedSpec && siteChoice && placedMce
    ? { site: siteChoice, mce: placedMce, flavor: selectedSpec.metadata.name }
    : null;
  const { data: suggestion } = useQuery<NameSuggestion>({
    queryKey: day1Keys.nameSuggestion(suggestFor),
    queryFn: () => day1Api.clusters.nameSuggestion(suggestFor ?? {}),
    enabled: suggestFor !== null,
    staleTime: 10_000,
    retry: false,
  });
  const suggestedName = suggestFor && suggestion?.name ? suggestion.name : null;
  const shownName = nameEdited ? clusterName : (suggestedName ?? clusterName);
  const trimmedName = shownName.trim();

  const chartName = chartClusterName(trimmedName);

  // A failed MCE read is not "no MCE of this env": check the name only against MCEs that loaded.
  const namingIssues = trimmedName
    ? nameProblems(trimmedName, site, selectedMce, site && !mcesLoading && !mcesError ? mces : undefined, sitePrefix)
    : [];
  const namePlaceholder = `ocp4-${selectedMce?.env ?? "<env>"}-<name>-${site ? `${sitePrefix}${site}` : "<site>"}-<letter>`;

  return { suggestFor, suggestion, suggestedName, shownName, trimmedName, chartName, namingIssues, namePlaceholder };
}
