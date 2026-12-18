"use client";

import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { ReviewDialog } from "@/components/common/review-dialog";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { toastMrOpened } from "@/lib/mr-toast";
import { writeErrorTitle } from "@/lib/write-errors";
import type { MRDetail, PendingSwap } from "@/types";

/**
 * Apply a pending replacement to the cluster (ADR-0076, point 3): one merge
 * request that swaps it on every NodePool that lists it, each of which rolls
 * every node. Confirmed first; a network one says its risk.
 */
export function ApplyDialog({ name, where, swap, lastCommitId, onClose }: {
  name: string;
  where: string;
  swap: PendingSwap;
  lastCommitId: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const apply = useMutation<MRDetail>({
    mutationFn: () => day1Api.policies.apply(name, swap.policy, where, lastCommitId),
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Apply MR");
      queryClient.invalidateQueries({ queryKey: day1Keys.clusters.one(name) });
      queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all });
      onClose();
    },
  });
  return (
    <ReviewDialog
      open
      onOpenChange={(open) => { if (!open && !apply.isPending) onClose(); }}
      title={`Apply ${swap.policy}?`}
      description="Opens a merge request on this cluster; every node of these NodePools rolls once it merges."
      onConfirm={() => apply.mutate()}
      isPending={apply.isPending}
      confirmLabel="Open MR"
    >
      <div className="grid gap-2 text-sm" data-testid="apply-dialog">
        <p className="font-mono text-xs">{swap.source} → {swap.target}</p>
        <ul className="grid gap-0.5 font-mono text-xs text-muted-foreground">
          {swap.nodepools.map((pool) => <li key={pool.nodepool}>{pool.name}</li>)}
        </ul>
        {swap.network && (
          <p className="flex items-start gap-1.5 text-xs text-status-warning-fg" data-testid="apply-risk">
            <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
            A template that does not fit the NICs leaves nodes without network: apply it on one cluster per hardware type first.
          </p>
        )}
        {apply.error != null && <ProblemList error={apply.error} title={writeErrorTitle(apply.error, "Apply was refused")} />}
      </div>
    </ReviewDialog>
  );
}
