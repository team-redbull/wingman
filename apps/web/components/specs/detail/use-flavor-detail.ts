"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { isApiError, errorMessages } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { useRollout } from "@/lib/rollout";
import { toastMrOpened } from "@/lib/mr-toast";
import { writeErrorTitle } from "@/lib/write-errors";
import type { SpecCluster, SpecCommit, SpecDetail, SpecDrift } from "@/types";

export type FlavorTab = "overview" | "clusters" | "drift" | "history";

/** A flavor's page: its reads (each tab's only while it is open), its delete, and what is open. */
export function useFlavorDetail(specName: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<FlavorTab>("overview");
  const [deleteReviewOpen, setDeleteReviewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);

  const { data: spec, isLoading, error: specError, refetch: refetchSpec } = useQuery<SpecDetail>({
    queryKey: day1Keys.specs.one(specName),
    queryFn: () => day1Api.specs.get(specName),
    staleTime: 60_000,
    // A delete sends this read's last_commit_id: re-read on every visit (a
    // cached copy renders meanwhile), so a change merged since is seen.
    refetchOnMount: "always",
    retry: (count, error) => !isApiError(error, "VALIDATION_ERROR") && !isApiError(error, "NOT_FOUND") && count < 2,
  });
  // A flavor file that does not parse answers 422 with every problem; it can still be deleted.
  const doesNotLoad = isApiError(specError, "VALIDATION_ERROR");

  // Read on every tab: the count is in the tab, and a flavor clusters follow can't be deleted.
  const { data: clusters, isLoading: clustersLoading, error: clustersError } = useQuery<SpecCluster[]>({
    queryKey: day1Keys.specs.clusters(specName),
    queryFn: () => day1Api.specs.clusters(specName),
    staleTime: 30_000,
    gcTime: 2 * 60_000,
  });

  const { data: driftResults, isLoading: driftLoading, error: driftError } = useQuery<SpecDrift[]>({
    queryKey: day1Keys.specs.drift(specName),
    queryFn: () => day1Api.specs.drift(specName),
    enabled: activeTab === "drift",
    staleTime: 60_000,
  });

  // The rollout of the newest version (ADR-0044): its panel on the Clusters tab, a line on the overview
  const { data: rollout } = useRollout(specName, activeTab === "overview" || activeTab === "clusters");

  const { data: history, isLoading: historyLoading, error: historyError } = useQuery<SpecCommit[]>({
    queryKey: day1Keys.specs.history(specName),
    queryFn: () => day1Api.specs.history(specName),
    enabled: activeTab === "history",
    staleTime: 60_000,
  });

  const { data: specAtSha, isLoading: specAtShaLoading, error: specAtShaError } = useQuery<string>({
    queryKey: day1Keys.specs.atSha(specName, selectedSha),
    queryFn: () => day1Api.specs.atSha(specName, selectedSha),
    enabled: !!selectedSha && activeTab === "history",
    staleTime: Infinity,
  });

  const deleteMutation = useMutation({
    // Guarded by the commit the flavor was read at (a flavor that does not load has none)
    mutationFn: () => day1Api.specs.remove(specName, spec?.last_commit_id),
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Delete MR");
      setDeleteReviewOpen(false);
      queryClient.invalidateQueries({ queryKey: day1Keys.specs.all });
      router.push("/specs");
    },
    onError: (err) => {
      // A stale read is never retried: the page says so and offers a reload
      if (isApiError(err, "REVISION_CONFLICT")) {
        setDeleteReviewOpen(false);
        return;
      }
      toast.error(writeErrorTitle(err, "Could not open the delete MR"), { description: errorMessages(err).join(" · ") });
    },
  });
  const deleteConflict = isApiError(deleteMutation.error, "REVISION_CONFLICT");

  /** After a 409: read the flavor (and its history) again, then the delete can be reviewed anew. */
  const reloadAfterConflict = async () => {
    deleteMutation.reset();
    await refetchSpec();
    queryClient.invalidateQueries({ queryKey: day1Keys.specs.history(specName) });
  };

  return {
    activeTab, setActiveTab, deleteReviewOpen, setDeleteReviewOpen, importOpen, setImportOpen, selectedSha, setSelectedSha,
    spec, isLoading, specError, doesNotLoad,
    clusters, clustersLoading, clustersError,
    driftResults, driftLoading, driftError,
    rollout,
    history, historyLoading, historyError,
    specAtSha, specAtShaLoading, specAtShaError,
    deleteMutation, deleteConflict, reloadAfterConflict,
  };
}
