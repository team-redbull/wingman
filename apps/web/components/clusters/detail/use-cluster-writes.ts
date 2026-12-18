"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessages, isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { day2Api } from "@/lib/api/day2";
import { toastMrOpened } from "@/lib/mr-toast";
import { writeErrorTitle } from "@/lib/write-errors";
import type { AddonDrift, ChangeResult, ModifyClusterRequest } from "@/types";
import type { ClusterPageState } from "./use-cluster-page";

/**
 * What a cluster's page writes: an edit of its file (a modify MR guarded by
 * the commit the edit started from), a delete MR, and the day2 install MRs
 * that fix its missing add-ons. A refused write is shown on the page.
 */
export function useClusterWrites(name: string, page: ClusterPageState) {
  const { cluster, where, chartsQuery, setActiveTab } = page;
  const router = useRouter();
  const queryClient = useQueryClient();
  const [editYaml, setEditYaml] = useState("");
  const [editBase, setEditBase] = useState<{ yaml: string; lastCommitId: string } | null>(null);
  const isEditing = editBase !== null;
  const [writeError, setWriteError] = useState<unknown>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [deleteReviewOpen, setDeleteReviewOpen] = useState(false);
  const [fixingAddon, setFixingAddon] = useState<AddonDrift | null>(null);

  /**
   * Install a missing spec addon on day2 with the values requested at create,
   * at the add-on's revision (ADR-0025: day2 refuses another version
   * unless it is an emergency pin). A write names the destination by the id
   * day2 resolved the name to.
   */
  const fixAddon = async (entry: AddonDrift): Promise<ChangeResult> => {
    const charts = await queryClient.fetchQuery(chartsQuery);
    return day2Api.destinations.install(charts.id, entry.team, entry.addon_name, { override_values: entry.override_values });
  };

  const addonFixMutation = useMutation({
    mutationFn: fixAddon,
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Fix MR");
      setFixingAddon(null);
      queryClient.invalidateQueries({ queryKey: day1Keys.clusters.drift(name) });
    },
    onError: (e) => toast.error(writeErrorTitle(e, "Fix failed"), { description: errorMessages(e).join(" · ") }),
  });

  /** One day2 MR per missing addon: the drift tab's Fix all, and what a sync leaves to day2. */
  const fixAllMutation = useMutation({
    mutationFn: async (entries: AddonDrift[]) => {
      const opened: ChangeResult[] = [];
      for (const entry of entries) opened.push(await fixAddon(entry));
      return opened;
    },
    onSuccess: (mrs) => {
      toast.success(`${mrs.length} fix MR${mrs.length !== 1 ? "s" : ""} opened`, {
        action: { label: "Approvals", onClick: () => router.push("/approvals") },
      });
      queryClient.invalidateQueries({ queryKey: day1Keys.clusters.drift(name) });
    },
    onError: (e) => {
      toast.error(writeErrorTitle(e, "A fix failed"), { description: errorMessages(e).join(" · ") });
      queryClient.invalidateQueries({ queryKey: day1Keys.clusters.drift(name) });
    },
  });

  const handleStartEdit = () => {
    if (!cluster) return;
    setEditYaml(cluster.yaml);
    setEditBase({ yaml: cluster.yaml, lastCommitId: cluster.last_commit_id });
    setWriteError(null);
    setActiveTab("nodepools");
  };

  const handleCancelEdit = () => {
    setEditBase(null);
    setWriteError(null);
  };

  /** After a 409: drop the stale edit and read the file again. */
  const reloadAfterConflict = async () => {
    setEditBase(null);
    setWriteError(null);
    await page.detail.refetch();
    queryClient.invalidateQueries({ queryKey: day1Keys.clusters.histories(name) });
  };

  const onWriteError = (e: unknown, what: string) => {
    setReviewOpen(false);
    setDeleteReviewOpen(false);
    setWriteError(e);
    // The page shows the problem itself (below the header); the toast only points at it.
    if (!isApiError(e, "REVISION_CONFLICT") && !isApiError(e, "VALIDATION_ERROR")) {
      toast.error(writeErrorTitle(e, `${what} failed`), { description: "The problem is shown on the page." });
    }
  };

  const deleteMutation = useMutation({
    mutationFn: (confirm: string) => day1Api.clusters.remove(name, where, cluster!.last_commit_id, confirm),
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Delete MR");
      setDeleteReviewOpen(false);
      queryClient.invalidateQueries({ queryKey: day1Keys.clusters.all });
      queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all });
    },
    onError: (e) => onWriteError(e, "Delete"),
  });

  /** The file the review confirmed (with the replacements it took, ADR-0076), and its summary. */
  const modifyMutation = useMutation({
    mutationFn: ({ content, summary }: { content: string; summary: string }) =>
      day1Api.clusters.modify(name, where, {
        updated_yaml: content,
        change_summary: summary,
        last_commit_id: editBase!.lastCommitId,
      } satisfies ModifyClusterRequest),
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Modify MR");
      setReviewOpen(false);
      setEditBase(null);
      queryClient.invalidateQueries({ queryKey: day1Keys.clusters.one(name) });
      queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all });
    },
    onError: (e) => onWriteError(e, "Modify"),
  });

  const unchanged = editBase !== null && editYaml.trim() === editBase.yaml.trim();

  return {
    editYaml, setEditYaml, editBase, isEditing, unchanged, writeError, setWriteError,
    reviewOpen, setReviewOpen, deleteReviewOpen, setDeleteReviewOpen, fixingAddon, setFixingAddon,
    handleStartEdit, handleCancelEdit, reloadAfterConflict, addonFixMutation, fixAllMutation, deleteMutation, modifyMutation,
  };
}

export type ClusterWrites = ReturnType<typeof useClusterWrites>;
