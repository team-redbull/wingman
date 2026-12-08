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

/**
 * A merge request's page: its read, what merging a flavor MR opens, the
 * approve and reject with their dialogs, the file editor, and the error an
 * action left.
 */
export function useMRDetail(id: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  // The head shown when the approve dialog opened; kept after close for the exit animation.
  const [reviewedSha, setReviewedSha] = useState("");
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  const ref = parseApprovalId(id);

  // Fetched fresh every time the page opens (never from a cache, see
  // providers.tsx), then never in the background: an approval names the head
  // shown here, so the diff must not change under the reviewer. A branch that
  // moved since is a 409 and a reload.
  const detail = useQuery<ApprovalDetail>({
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
  const flavorMr = ref?.service === "day1" && ref.repo === "specs" && detail.data?.mr.state === "opened";
  const rollout = useApprovalRollout(id, ref?.iid ?? 0, detail.data?.mr.sha, flavorMr);
  const opens = flavorMr && rollout.data?.applies === true ? rollout.data : undefined;

  /** Refresh the lists, and once merged or closed what the MR touched; the caller sets or refetches this page's detail. */
  const afterChange = (closed = false) => {
    queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all, predicate: (q) => q.queryKey[1] !== "detail" });
    queryClient.invalidateQueries({ queryKey: day1Keys.audit.all });
    if (closed && ref) for (const filters of changedBy(ref)) queryClient.invalidateQueries(filters);
  };

  /** An approve or reject that did not go through: its dialog closes and the page says why. */
  const failed = (close: () => void) => (e: unknown) => {
    close();
    setActionError(e);
  };

  const approve = useMutation({
    mutationFn: (sha: string) => day1Api.approvals.approve(ref!, sha),
    onSuccess: (mr) => {
      const flavor = opens?.spec_name;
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
      detail.refetch();
    },
    onError: failed(() => setApproveOpen(false)),
  });

  const reject = useMutation({
    mutationFn: () => day1Api.approvals.reject(ref!),
    onSuccess: (mr) => {
      toast.success(`!${mr.iid} rejected`);
      setRejectOpen(false);
      afterChange(true);
      detail.refetch();
    },
    onError: failed(() => setRejectOpen(false)),
  });

  return {
    ref, detail, flavorMr, rollout, opens,
    editing, approveOpen, setApproveOpen, rejectOpen, setRejectOpen, reviewedSha, actionError,
    approve, reject,
    /** Review the head shown now: the approve names it, whatever is pushed meanwhile. */
    startApprove: (sha: string) => { setActionError(null); setReviewedSha(sha); setApproveOpen(true); },
    startEdit: () => { setActionError(null); setEditing(true); },
    stopEdit: () => setEditing(false),
    startReject: () => { setActionError(null); setRejectOpen(true); },
    /** After a 409: read the MR again, and review its new head. */
    reload: async () => {
      setActionError(null);
      setEditing(false);
      await detail.refetch();
    },
    /** A commit the edit panel made: its answer is the new detail, shown without a read. */
    saved: (next: ApprovalDetail) => {
      queryClient.setQueryData(day1Keys.approvals.detail(id), next);
      setEditing(false);
      afterChange();
    },
  };
}
