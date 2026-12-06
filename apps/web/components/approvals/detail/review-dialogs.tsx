"use client";

import { ReviewDialog } from "@/components/common/review-dialog";
import { opensText } from "@/components/specs/approval-rollout";
import type { ApprovalRollout, MRDetail } from "@/types";

function Row({ label, valueClassName, children }: { label: string; valueClassName: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="text-muted-foreground w-28 shrink-0">{label}</span>
      <span className={valueClassName}>{children}</span>
    </div>
  );
}

/** The MR's title and requester, at the top of both reviews. */
function WhoAndWhat({ mr }: { mr: MRDetail }) {
  return (
    <>
      <Row label="Title" valueClassName="font-semibold break-words min-w-0">{mr.title}</Row>
      <Row label="Author" valueClassName="font-medium">{mr.author.username}</Row>
    </>
  );
}

export interface ApproveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mr: MRDetail | undefined;
  filesChanged: number;
  reviewedSha: string;
  /** What merging a flavor MR opens, when it opens cluster MRs (ADR-0044). */
  opens: ApprovalRollout | undefined;
  onConfirm: () => void;
  isPending: boolean;
}

/** Approve: names the head shown on this page when the dialog opened. */
export function ApproveDialog({ open, onOpenChange, mr, filesChanged, reviewedSha, opens, onConfirm, isPending }: ApproveDialogProps) {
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
          <WhoAndWhat mr={mr} />
          <Row label="Files changed" valueClassName="font-medium">{filesChanged}</Row>
          <Row label="Commit" valueClassName="font-mono text-xs font-medium">{reviewedSha.slice(0, 12)}</Row>
          <Row label="Merging into" valueClassName="font-mono text-xs font-medium">{mr.target_branch}</Row>
          {opens && (
            <div className="flex gap-3 pt-2 border-t" data-testid="approve-rollout-opens">
              <span className="text-muted-foreground w-28 shrink-0">Then</span>
              <span className="min-w-0">
                <span className="font-medium">{opensText(opens)}</span>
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

/** Reject: closes the MR without merging. */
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
          <WhoAndWhat mr={mr} />
        </div>
      )}
    </ReviewDialog>
  );
}
