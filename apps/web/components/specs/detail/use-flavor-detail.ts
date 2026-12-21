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
import { useShownNetwork } from "@/stores/network-store";
import type { SpecCluster, SpecCommit, SpecDetail, SpecDrift } from "@/types";
import { doesNotLoad, type FlavorTab } from "./model";

/**
 * A flavor's page: the open tab, its reads (a tab's own only while it is
 * open), the commit picked in History, the delete and its review, and the
 * import sheet.
 */
export function useFlavorDetail(specName: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<FlavorTab>("overview");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);

  const spec = useQuery<SpecDetail>({
    queryKey: day1Keys.specs.one(specName),
    queryFn: () => day1Api.specs.get(specName),
    staleTime: 60_000,
    // A delete sends this read's last_commit_id: re-read on every visit (a
    // cached copy renders meanwhile), so a change merged since is seen.
    refetchOnMount: "always",
    retry: (count, error) => !doesNotLoad(error) && !isApiError(error, "NOT_FOUND") && count < 2,
  });

  // Read on every tab: the count is in the tab, and a flavor clusters follow can't be deleted.
  const clusters = useQuery<SpecCluster[]>({
    queryKey: day1Keys.specs.clusters(specName),
    queryFn: () => day1Api.specs.clusters(specName),
    staleTime: 30_000,
    gcTime: 2 * 60_000,
  });

  const drift = useQuery<SpecDrift[]>({
    queryKey: day1Keys.specs.drift(specName),
    queryFn: () => day1Api.specs.drift(specName),
    enabled: tab === "drift",
    staleTime: 60_000,
  });

  // The rollout of the newest version (ADR-0044): its panel on the Clusters tab, a line on the overview;
  // another network's rollouts are its own (ADR-0081)
  const remote = useShownNetwork() !== null;
  const { data: rollout } = useRollout(specName, !remote && (tab === "overview" || tab === "clusters"));

  const history = useQuery<SpecCommit[]>({
    queryKey: day1Keys.specs.history(specName),
    queryFn: () => day1Api.specs.history(specName),
    enabled: tab === "history",
    staleTime: 60_000,
  });

  const atSha = useQuery<string>({
    queryKey: day1Keys.specs.atSha(specName, selectedSha),
    queryFn: () => day1Api.specs.atSha(specName, selectedSha),
    enabled: !!selectedSha && tab === "history",
    staleTime: Infinity,
  });

  const remove = useMutation({
    // Guarded by the commit the flavor was read at (a flavor that does not load has none)
    mutationFn: () => day1Api.specs.remove(specName, spec.data?.last_commit_id),
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Delete MR");
      setDeleteOpen(false);
      queryClient.invalidateQueries({ queryKey: day1Keys.specs.all });
      router.push("/specs");
    },
    onError: (err) => {
      // A stale read is never retried: the page says so and offers a reload
      if (isApiError(err, "REVISION_CONFLICT")) {
        setDeleteOpen(false);
        return;
      }
      toast.error(writeErrorTitle(err, "Could not open the delete MR"), { description: errorMessages(err).join(" · ") });
    },
  });

  /** After a 409: read the flavor (and its history) again, then the delete can be reviewed anew. */
  const reloadAfterConflict = async () => {
    remove.reset();
    await spec.refetch();
    queryClient.invalidateQueries({ queryKey: day1Keys.specs.history(specName) });
  };

  return {
    tab, setTab, deleteOpen, setDeleteOpen, importOpen, setImportOpen, selectedSha, setSelectedSha,
    spec, clusters, drift, rollout, history, atSha,
    remove, deleteConflict: isApiError(remove.error, "REVISION_CONFLICT"), reloadAfterConflict,
  };
}
