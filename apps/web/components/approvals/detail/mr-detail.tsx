"use client";

import Link from "next/link";
import { ArrowLeft, ExternalLink, Files } from "lucide-react";
import { isApiError } from "@/lib/api-client";
import { useAuthStore, useIsAdmin } from "@/stores/auth-store";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState } from "@/components/common/empty-state";
import { ApprovalRolloutPanel } from "@/components/specs/approval-rollout";
import { ActionError } from "./action-error";
import { ApprovalSkeleton } from "./approval-skeleton";
import { EditMRPanel } from "./edit-mr-panel";
import { FileDiffCard } from "./file-diff-card";
import { MRMetaCard } from "./mr-meta-card";
import { ApproveDialog, RejectDialog } from "./review-dialogs";
import { useMRDetail } from "./use-mr-detail";

/** A merge request's page: what it changes, and an admin's approve, edit and reject. */
export function MRDetailContent({ id }: { id: string }) {
  const isAdmin = useIsAdmin();
  const username = useAuthStore((s) => s.user?.username);
  const {
    ref, data, isLoading, error,
    flavorMr, rollout, rolloutApplies,
    editing, setEditing, reviewedSha, setReviewedSha,
    approveOpen, setApproveOpen, rejectReviewOpen, setRejectReviewOpen, actionError, setActionError,
    approveMutation, rejectMutation, reload, saved,
  } = useMRDetail(id);

  // An address that names no MR is an error to correct, not an empty list
  if (!ref) {
    return (
      <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-4" data-testid="approval-invalid-id">
        <ProblemList
          title="Invalid MR ID"
          lines={[`"${id}" names no merge request. Expected day1-123, specs-45 or day2-<team>-67.`]}
        />
        <Link href="/approvals" className={buttonVariants({ variant: "outline", size: "sm" })}>
          <ArrowLeft className="h-4 w-4 mr-1.5" />Back to approvals
        </Link>
      </div>
    );
  }

  const mr = data?.mr;
  const diffs = data?.diffs ?? [];
  const isOwnChange = Boolean(mr && username && mr.author.username === username);

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link href="/approvals" className={buttonVariants({ variant: "ghost", size: "icon" })}>
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="flex-1 min-w-0">
          {isLoading ? (
            <Skeleton className="h-7 w-64" />
          ) : (
            <h1
              className="text-2xl font-bold tracking-tight truncate"
              style={{ fontFamily: "var(--font-heading, var(--font-sans))" }}
              title={mr?.title}
            >
              {mr?.title}
            </h1>
          )}
        </div>
        {mr && (
          <a
            href={mr.web_url}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            title="Open in GitLab"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        )}
      </div>

      {error ? (
        <ProblemList error={error} title={isApiError(error, 404) ? "This merge request does not exist or is not a Wingman MR" : "The merge request could not be loaded"} />
      ) : isLoading ? (
        <ApprovalSkeleton />
      ) : mr ? (
        <>
          <MRMetaCard
            mr={mr}
            showActions={isAdmin && mr.state === "opened" && !editing}
            isOwnChange={isOwnChange}
            onApprove={() => { setActionError(null); setReviewedSha(mr.sha); setApproveOpen(true); }}
            onEdit={() => { setActionError(null); setEditing(true); }}
            onReject={() => { setActionError(null); setRejectReviewOpen(true); }}
          />

          {actionError !== null && <ActionError error={actionError} onReload={reload} />}

          {flavorMr && <ApprovalRolloutPanel rollout={rollout.data} isLoading={rollout.isLoading} error={rollout.error} />}

          {editing && (
            <div className="bg-card rounded-xl border shadow-sm p-5">
              <EditMRPanel
                mr={mr}
                mrRef={ref}
                diffs={diffs}
                onSaved={saved}
                onCancel={() => setEditing(false)}
              />
            </div>
          )}

          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">
              Changed Files ({diffs.length})
            </h2>
            {diffs.length === 0 ? (
              <EmptyState
                icon={Files}
                title="No changed files"
                description="GitLab lists no file changes for this merge request."
                bordered
                data-testid="approval-no-files"
              />
            ) : (
              diffs.map((diff, i) => <FileDiffCard key={i} diff={diff} />)
            )}
          </div>
        </>
      ) : null}

      <ApproveDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        mr={mr}
        filesChanged={diffs.length}
        reviewedSha={reviewedSha}
        rollout={rolloutApplies ? rollout.data : undefined}
        onConfirm={() => approveMutation.mutate(reviewedSha)}
        isPending={approveMutation.isPending}
      />

      <RejectDialog
        open={rejectReviewOpen}
        onOpenChange={setRejectReviewOpen}
        mr={mr}
        onConfirm={() => rejectMutation.mutate()}
        isPending={rejectMutation.isPending}
      />
    </div>
  );
}
