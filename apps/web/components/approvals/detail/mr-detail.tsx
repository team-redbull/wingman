"use client";

import Link from "next/link";
import { ArrowLeft, ExternalLink, Files } from "lucide-react";
import { isApiError } from "@/lib/api-client";
import { useAuthStore, useIsAdmin } from "@/stores/auth-store";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { StaleAlert } from "@/components/common/stale-alert";
import { EmptyState } from "@/components/common/empty-state";
import { ApprovalRolloutPanel } from "@/components/specs/approval-rollout";
import { useFrozenPaths } from "@/components/freezes/use-freezes";
import type { FileDiff, MRDetail } from "@/types";
import { ApprovalSkeleton } from "./approval-skeleton";
import { EditMRPanel } from "./edit-mr-panel";
import { FileDiffCard } from "./file-diff-card";
import { actionErrorTitle, BRANCH_MOVED, isOwnChange, loadErrorTitle } from "./model";
import { MRMetaCard } from "./mr-meta-card";
import { ApproveDialog, RejectDialog } from "./review-dialogs";
import { useMRDetail } from "./use-mr-detail";

/** An address that names no MR is an error to correct, not an empty list. */
function InvalidId({ id }: { id: string }) {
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

function Header({ mr, isLoading }: { mr: MRDetail | undefined; isLoading: boolean }) {
  return (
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
  );
}

/** A refused approve or reject; a moved branch offers a reload. */
function ActionError({ error, onReload }: { error: unknown; onReload: () => void }) {
  if (isApiError(error, "REVISION_CONFLICT")) return <StaleAlert message={BRANCH_MOVED} onReload={onReload} />;
  return <ProblemList error={error} title={actionErrorTitle(error)} />;
}

function ChangedFiles({ diffs }: { diffs: FileDiff[] }) {
  return (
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
  );
}

/** A merge request's page: what it changes, and an admin's approve, edit and reject. */
export function MRDetailContent({ id }: { id: string }) {
  const isAdmin = useIsAdmin();
  const username = useAuthStore((s) => s.user?.username);
  const page = useMRDetail(id);
  const { ref, detail, rollout } = page;
  const diffs = detail.data?.diffs ?? [];
  // Merging or editing a change a freeze covers waits for it (ADR-0079); a freeze's own MR never does
  const frozen = useFrozenPaths(diffs.flatMap((d) => [d.old_path, d.new_path]));

  if (!ref) return <InvalidId id={id} />;

  const mr = detail.data?.mr;

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <Header mr={mr} isLoading={detail.isLoading} />

      {detail.error ? (
        <ProblemList error={detail.error} title={loadErrorTitle(detail.error)} />
      ) : detail.isLoading ? (
        <ApprovalSkeleton />
      ) : mr ? (
        <>
          <MRMetaCard
            mr={mr}
            showActions={isAdmin && mr.state === "opened" && !page.editing}
            isOwnChange={isOwnChange(mr, username)}
            frozen={frozen}
            onApprove={() => page.startApprove(mr.sha)}
            onEdit={page.startEdit}
            onReject={page.startReject}
          />
          {page.actionError !== null && <ActionError error={page.actionError} onReload={page.reload} />}
          {page.flavorMr && <ApprovalRolloutPanel rollout={rollout.data} isLoading={rollout.isLoading} error={rollout.error} />}
          {page.editing && (
            <div className="bg-card rounded-xl border shadow-sm p-5">
              <EditMRPanel mr={mr} mrRef={ref} diffs={diffs} onSaved={page.saved} onCancel={page.stopEdit} />
            </div>
          )}
          <ChangedFiles diffs={diffs} />
        </>
      ) : null}

      <ApproveDialog
        open={page.approveOpen}
        onOpenChange={page.setApproveOpen}
        mr={mr}
        filesChanged={diffs.length}
        reviewedSha={page.reviewedSha}
        opens={page.opens}
        onConfirm={() => page.approve.mutate(page.reviewedSha)}
        isPending={page.approve.isPending}
      />
      <RejectDialog
        open={page.rejectOpen}
        onOpenChange={page.setRejectOpen}
        mr={mr}
        onConfirm={() => page.reject.mutate()}
        isPending={page.reject.isPending}
      />
    </div>
  );
}
