"use client";

import { ReviewDialog } from "@/components/common/review-dialog";
import { ProblemList } from "@/components/common/problem-list";
import type { SpecCluster } from "@/types";
import { followText, type Read } from "./model";

function Row({ label, valueClassName, children, testId }: {
  label: string;
  valueClassName: string;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex gap-3" data-testid={testId}>
      <span className="text-muted-foreground w-24 shrink-0">{label}</span>
      <span className={valueClassName}>{children}</span>
    </div>
  );
}

/** Which clusters the delete leaves following a flavor that is gone, as far as they could be read. */
function UsedBy({ clusters }: { clusters: Read<SpecCluster[]> }) {
  if (clusters.error) {
    return (
      <Row label="⚠ Used by" valueClassName="font-medium text-status-warning-fg" testId="spec-delete-clusters-unknown">
        Could not be checked — any cluster that follows this flavor keeps its file, but follows a flavor that is gone
      </Row>
    );
  }
  if (!clusters.data) return null;
  const followers = clusters.data.length;
  return (
    <Row label="Used by" valueClassName="font-medium">
      {followers === 0 ? "No cluster follows this flavor" : `${followText(followers)} it`}
    </Row>
  );
}

export interface DeleteFlavorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  specName: string;
  /** `undefined` when the flavor does not load. */
  version: string | undefined;
  clusters: Read<SpecCluster[]>;
  onConfirm: () => void;
  isPending: boolean;
  error: Error | null;
}

/** The delete's review: the flavor, its version and who follows it; confirming opens the delete MR. */
export function DeleteFlavorDialog({
  open, onOpenChange, specName, version, clusters, onConfirm, isPending, error,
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
        <Row label="Flavor" valueClassName="font-semibold break-all">{specName}</Row>
        <Row label="Version" valueClassName="font-medium">{version ?? "— (does not load)"}</Row>
        <UsedBy clusters={clusters} />
        <p className="text-xs text-muted-foreground pt-1">
          This action is irreversible once the MR is merged.
        </p>
      </div>
      {clusters.error && (
        <ProblemList error={clusters.error} title="The clusters following this flavor could not be loaded" />
      )}
      {error && <ProblemList error={error} />}
    </ReviewDialog>
  );
}
