"use client";

import { ReviewDialog } from "@/components/common/review-dialog";
import { ProblemList } from "@/components/common/problem-list";
import type { SpecCluster, SpecDetail } from "@/types";

export interface DeleteFlavorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  specName: string;
  spec: SpecDetail | undefined;
  clusters: SpecCluster[] | undefined;
  clustersError: Error | null;
  followers: number;
  /** "3 clusters follow" */
  follow: string;
  onConfirm: () => void;
  isPending: boolean;
  error: Error | null;
}

export function DeleteFlavorDialog({
  open, onOpenChange, specName, spec, clusters, clustersError, followers, follow, onConfirm, isPending, error,
}: DeleteFlavorDialogProps) {
  return (
    <ReviewDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Review: Delete Flavor "${specName}"`}
      description="This will create a GitLab MR to delete this flavor. The change requires approval before merging."
      onConfirm={onConfirm}
      isPending={isPending}
      confirmLabel="Confirm — Delete Flavor MR"
      confirmVariant="destructive"
    >
      <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm space-y-2">
        <div className="flex gap-3">
          <span className="text-muted-foreground w-24 shrink-0">Flavor</span>
          <span className="font-semibold break-all">{specName}</span>
        </div>
        <div className="flex gap-3">
          <span className="text-muted-foreground w-24 shrink-0">Version</span>
          <span className="font-medium">{spec?.metadata.version ?? "— (does not load)"}</span>
        </div>
        {clustersError ? (
          <div className="flex gap-3" data-testid="spec-delete-clusters-unknown">
            <span className="text-muted-foreground w-24 shrink-0">⚠ Used by</span>
            <span className="font-medium text-status-warning-fg">
              Could not be checked — any cluster that follows this flavor keeps its file, but follows a flavor that is gone
            </span>
          </div>
        ) : clusters && (
          <div className="flex gap-3">
            <span className="text-muted-foreground w-24 shrink-0">Used by</span>
            <span className="font-medium">
              {followers === 0 ? "No cluster follows this flavor" : `${follow} it`}
            </span>
          </div>
        )}
        <p className="text-xs text-muted-foreground pt-1">
          This action is irreversible once the MR is merged.
        </p>
      </div>
      {clustersError && (
        <ProblemList error={clustersError} title="The clusters following this flavor could not be loaded" />
      )}
      {error && <ProblemList error={error} />}
    </ReviewDialog>
  );
}
