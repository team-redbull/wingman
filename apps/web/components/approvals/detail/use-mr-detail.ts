"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { parseApprovalId } from "@/lib/approvals";
import { changedBy } from "@/lib/approval-changes";
import { useApprovalRollout } from "@/components/specs/approval-rollout";
import type { ApprovalDetail } from "@/types";

/** A merge request's page: its read, its approve and reject, and the edit, the dialogs and the error open on it. */
export function useMRDetail(id: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  // The head shown when the approve dialog opened; kept after close for the exit animation.
  const [reviewedSha, setReviewedSha] = useState("");
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectReviewOpen, setRejectReviewOpen] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const ref = parseApprovalId(id);

  // Fetched fresh every time the page opens (never from a cache, see
  // providers.tsx), then never in the background: an approval names the head
  // shown here, so the diff must not change under the reviewer. A branch that
  // moved since is a 409 and a reload.
  const { data, isLoading, error, refetch } = useQuery<ApprovalDetail>({
    queryKey: day1Keys.approvals.detail(id),
    queryFn: () => day1Api.approvals.detail(ref!),
    enabled: ref !== null,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // A flavor MR, still open: what merging it opens, one MR per cluster (ADR-0044)
  const flavorMr = ref?.service === "day1" && ref.repo === "specs" && data?.mr.state === "opened";
  const rollout = useApprovalRollout(id, ref?.iid ?? 0, data?.mr.sha, flavorMr);
  const rolloutApplies = flavorMr && rollout.data?.applies === true;

  /** Refresh the lists, and once merged or closed what the MR touched; the caller sets or refetches this page's detail. */
  const afterChange = (closed = false) => {
    queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all, predicate: (q) => q.queryKey[1] !== "detail" });
    queryClient.invalidateQueries({ queryKey: day1Keys.audit.all });
    if (closed && ref) for (const filters of changedBy(ref)) queryClient.invalidateQueries(filters);
  };

  const approveMutation = useMutation({
    mutationFn: (sha: string) => day1Api.approvals.approve(ref!, sha),
    onSuccess: (mr) => {
      const flavor = rolloutApplies ? rollout.data?.spec_name : null;
      toast.success(
        `!${mr.iid} approved and merged`,
        flavor
          ? {
              description: "Each cluster's merge request opens now; the flavor's Clusters tab shows the rollout.",
              action: { label: "Rollout", onClick: () => router.push(`/specs/${encodeURIComponent(flavor)}`) },
            }
          : undefined
      );
      setApproveOpen(false);
      afterChange(true);
      refetch();
    },
    onError: (e) => {
      setApproveOpen(false);
      setActionError(e);
    },
  });

  const rejectMutation = useMutation({
    mutationFn: () => day1Api.approvals.reject(ref!),
    onSuccess: (mr) => {
      toast.success(`!${mr.iid} rejected`);
      setRejectReviewOpen(false);
      afterChange(true);
      refetch();
    },
    onError: (e) => {
      setRejectReviewOpen(false);
      setActionError(e);
    },
  });

  const reload = async () => {
    setActionError(null);
    setEditing(false);
    await refetch();
  };

  /** A commit the edit panel made: its answer is the new detail, shown without a read. */
  const saved = (detail: ApprovalDetail) => {
    queryClient.setQueryData(day1Keys.approvals.detail(id), detail);
    setEditing(false);
    afterChange();
  };

  return {
    ref, data, isLoading, error,
    flavorMr, rollout, rolloutApplies,
    editing, setEditing, reviewedSha, setReviewedSha,
    approveOpen, setApproveOpen, rejectReviewOpen, setRejectReviewOpen, actionError, setActionError,
    approveMutation, rejectMutation, reload, saved,
  };
}
