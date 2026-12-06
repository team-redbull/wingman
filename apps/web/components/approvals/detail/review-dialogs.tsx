"use client";

import { ReviewDialog } from "@/components/common/review-dialog";
import { opensText } from "@/components/specs/approval-rollout";
import type { ApprovalRollout, MRDetail } from "@/types";

export interface ApproveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mr: MRDetail | undefined;
  filesChanged: number;
  reviewedSha: string;
  /** What merging a flavor MR opens, when it opens any (ADR-0044). */
  rollout: ApprovalRollout | undefined;
  onConfirm: () => void;
  isPending: boolean;
}

/** Approve: names the head shown on this page when the dialog opened */
export function ApproveDialog({ open, onOpenChange, mr, filesChanged, reviewedSha, rollout, onConfirm, isPending }: ApproveDialogProps) {
  return (
    <ReviewDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Review: Approve & Merge MR"
      description="You are about to approve and merge exactly the commit reviewed here. If anything was pushed to the branch since, nothing is merged and you are asked to review again."
      onConfirm={onConfirm}
      isPending={isPending}
      confirmLabel="Approve & Merge"
      pendingLabel="Approving and merging…"
    >
      {mr && (
        <div className="rounded-lg border bg-muted/30 p-4 text-sm space-y-2">
          <div className="flex gap-3">
            <span className="text-muted-foreground w-28 shrink-0">Title</span>
            <span className="font-semibold break-words min-w-0">{mr.title}</span>
          </div>
          <div className="flex gap-3">
            <span className="text-muted-foreground w-28 shrink-0">Author</span>
            <span className="font-medium">{mr.author.username}</span>
          </div>
          <div className="flex gap-3">
            <span className="text-muted-foreground w-28 shrink-0">Files changed</span>
            <span className="font-medium">{filesChanged}</span>
          </div>
          <div className="flex gap-3">
            <span className="text-muted-foreground w-28 shrink-0">Commit</span>
            <span className="font-mono text-xs font-medium">{reviewedSha.slice(0, 12)}</span>
          </div>
          <div className="flex gap-3">
            <span className="text-muted-foreground w-28 shrink-0">Merging into</span>
            <span className="font-mono text-xs font-medium">{mr.target_branch}</span>
          </div>
          {rollout && (
            <div className="flex gap-3 pt-2 border-t" data-testid="approve-rollout-opens">
              <span className="text-muted-foreground w-28 shrink-0">Then</span>
              <span className="min-w-0">
                <span className="font-medium">{opensText(rollout)}</span>
                <span className="text-muted-foreground">
                  , one per cluster, each merged by its customer when ready. Nothing changes on a cluster until its
                  own merges.
                </span>
              </span>
            </div>
          )}
        </div>
      )}
    </ReviewDialog>
  );
}

export interface RejectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mr: MRDetail | undefined;
  onConfirm: () => void;
  isPending: boolean;
}

export function RejectDialog({ open, onOpenChange, mr, onConfirm, isPending }: RejectDialogProps) {
  return (
    <ReviewDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Review: Reject MR"
      description="This closes the MR without merging. The requester opens a new one to try again."
      onConfirm={onConfirm}
      isPending={isPending}
      confirmLabel="Confirm — Reject MR"
      confirmVariant="destructive"
      pendingLabel="Closing the MR…"
    >
      {mr && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm space-y-2">
          <div className="flex gap-3">
            <span className="text-muted-foreground w-28 shrink-0">Title</span>
            <span className="font-semibold break-words min-w-0">{mr.title}</span>
          </div>
          <div className="flex gap-3">
            <span className="text-muted-foreground w-28 shrink-0">Author</span>
            <span className="font-medium">{mr.author.username}</span>
          </div>
        </div>
      )}
    </ReviewDialog>
  );
}
