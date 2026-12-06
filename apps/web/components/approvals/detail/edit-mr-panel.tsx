"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { X, FileEdit, Eye } from "lucide-react";
import { toast } from "sonner";
import { isApiError } from "@/lib/api-client";
import { day1Api } from "@/lib/api/day1";
import type { MRRef } from "@/lib/approvals";
import { computeLineDiff } from "@/lib/diff";
import { writeErrorTitle } from "@/lib/write-errors";
import { ReviewDialog } from "@/components/common/review-dialog";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState } from "@/components/common/empty-state";
import type { ApprovalDetail, FileDiff, MRDetail, UpdateMRFile } from "@/types";
import { BRANCH_MOVED, newFileContent } from "./model";

export interface EditMRPanelProps {
  mr: MRDetail;
  mrRef: MRRef;
  diffs: FileDiff[];
  onSaved: (detail: ApprovalDetail) => void;
  onCancel: () => void;
}

export function EditMRPanel({ mr, mrRef, diffs, onSaved, onCancel }: EditMRPanelProps) {
  const editableDiffs = diffs.filter((d) => d.new_file && d.diff);
  const lockedCount = diffs.filter((d) => !d.deleted_file && !d.new_file).length;

  const [fileContents, setFileContents] = useState<Record<string, string>>(() =>
    Object.fromEntries(editableDiffs.map((d) => [d.new_path, newFileContent(d)]))
  );
  const [message, setMessage] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  const updateMutation = useMutation({
    mutationFn: () => {
      const files: UpdateMRFile[] = editableDiffs
        .filter((d) => fileContents[d.new_path] !== newFileContent(d))
        .map((d) => ({ path: d.new_path, content: fileContents[d.new_path] ?? "" }));
      // Both services refuse the commit if the branch moved past the head reviewed here (ADR-0006)
      return day1Api.approvals.update(mrRef, { files, message, sha: mr.sha });
    },
    onSuccess: (detail) => {
      toast.success("Changes committed to the MR branch — review them again before approving");
      setReviewOpen(false);
      onSaved(detail);
    },
    onError: (e) => {
      setReviewOpen(false);
      setSaveError(e);
    },
  });

  // A combined diff of the edited files for the review dialog
  const reviewDiff = editableDiffs
    .map((d) => {
      const fileDiff = computeLineDiff(newFileContent(d), fileContents[d.new_path] ?? "");
      if (!fileDiff) return null;
      return `--- a/${d.new_path}\n+++ b/${d.new_path}\n${fileDiff.split("\n").slice(2).join("\n")}`;
    })
    .filter(Boolean)
    .join("\n\n");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Edit MR Files</h2>
        <button onClick={onCancel} aria-label="Close editor" className="text-muted-foreground hover:text-foreground transition-colors">
          <X className="h-4 w-4" />
        </button>
      </div>
      {lockedCount > 0 && (
        <p className="text-xs text-muted-foreground">
          {lockedCount} changed file{lockedCount !== 1 ? "s" : ""} can only be edited{" "}
          <a href={mr.web_url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">in GitLab</a>:
          the diff holds only the changed lines, not the whole file.
        </p>
      )}
      {saveError !== null && (
        isApiError(saveError, "REVISION_CONFLICT")
          ? <ProblemList error={saveError} title={BRANCH_MOVED} />
          : <ProblemList error={saveError} title={writeErrorTitle(saveError, "The edit was refused")} />
      )}
      {editableDiffs.length === 0 ? (
        <EmptyState
          icon={FileEdit}
          title="No file in this MR can be edited here"
          description="Only the files a merge request adds can be edited on this page."
          bordered
          data-testid="approval-nothing-editable"
        />
      ) : (
        <>
          <input
            type="text"
            placeholder="Commit message (optional)"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
          {editableDiffs.map((d) => (
            <div key={d.new_path} className="space-y-1.5">
              <label htmlFor={`edit-${d.new_path}`} className="text-xs font-mono font-medium text-muted-foreground break-all">{d.new_path}</label>
              <textarea
                id={`edit-${d.new_path}`}
                className="w-full font-mono text-xs bg-zinc-950 text-zinc-200 p-3 rounded-lg min-h-[200px] focus:outline-none resize-y leading-5"
                value={fileContents[d.new_path] ?? ""}
                onChange={(e) => setFileContents((prev) => ({ ...prev, [d.new_path]: e.target.value }))}
                spellCheck={false}
              />
            </div>
          ))}
          <button
            onClick={() => { setSaveError(null); setReviewOpen(true); }}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90 transition-colors disabled:opacity-60"
          >
            <Eye className="h-4 w-4" />
            Review & Submit Changes
          </button>
        </>
      )}

      <ReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        title="Review: Edit MR Files"
        description={
          reviewDiff
            ? "Changed lines are highlighted. Submitting adds a commit on top of the MR branch (never a force-push); the MR then needs a fresh review."
            : "No changes detected — the files are identical to the current MR content."
        }
        diff={reviewDiff || undefined}
        onConfirm={() => updateMutation.mutate()}
        isPending={updateMutation.isPending}
        confirmLabel="Submit Changes"
        pendingLabel="Committing to the MR branch…"
        confirmDisabled={!reviewDiff}
      >
        {!reviewDiff && (
          <p className="text-sm text-muted-foreground italic text-center py-4">Nothing changed.</p>
        )}
      </ReviewDialog>
    </div>
  );
}
