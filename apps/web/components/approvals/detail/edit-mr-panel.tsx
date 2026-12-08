"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { X, FileEdit, Eye } from "lucide-react";
import { toast } from "sonner";
import { day1Api } from "@/lib/api/day1";
import type { MRRef } from "@/lib/approvals";
import { plural } from "@/lib/utils";
import { ReviewDialog } from "@/components/common/review-dialog";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState } from "@/components/common/empty-state";
import type { ApprovalDetail, FileDiff, MRDetail } from "@/types";
import { changedFiles, editableFiles, editDiff, editErrorTitle, initialContents, lockedFileCount, type FileContents } from "./model";

/** The changed files the panel cannot edit, and where they can be. */
function LockedNote({ count, webUrl }: { count: number; webUrl: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      {plural(count, "changed file")} can only be edited{" "}
      <a href={webUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">in GitLab</a>:
      the diff holds only the changed lines, not the whole file.
    </p>
  );
}

interface FileEditorsProps {
  editable: FileDiff[];
  contents: FileContents;
  onChange: (path: string, text: string) => void;
  message: string;
  onMessage: (message: string) => void;
  onReview: () => void;
}

/** The commit message, a text box per file the MR adds, and the review. */
function FileEditors({ editable, contents, onChange, message, onMessage, onReview }: FileEditorsProps) {
  return (
    <>
      <input
        type="text"
        placeholder="Commit message (optional)"
        value={message}
        onChange={(e) => onMessage(e.target.value)}
        className="w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50"
      />
      {editable.map(({ new_path: path }) => (
        <div key={path} className="space-y-1.5">
          <label htmlFor={`edit-${path}`} className="text-xs font-mono font-medium text-muted-foreground break-all">{path}</label>
          <textarea
            id={`edit-${path}`}
            className="w-full font-mono text-xs bg-zinc-950 text-zinc-200 p-3 rounded-lg min-h-[200px] focus:outline-none resize-y leading-5"
            value={contents[path] ?? ""}
            onChange={(e) => onChange(path, e.target.value)}
            spellCheck={false}
          />
        </div>
      ))}
      <button
        onClick={onReview}
        className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90 transition-colors disabled:opacity-60"
      >
        <Eye className="h-4 w-4" />
        Review & Submit Changes
      </button>
    </>
  );
}

export interface EditMRPanelProps {
  mr: MRDetail;
  mrRef: MRRef;
  diffs: FileDiff[];
  onSaved: (detail: ApprovalDetail) => void;
  onCancel: () => void;
}

/** Edit the files the MR adds: a commit on top of its branch, then a fresh review. */
export function EditMRPanel({ mr, mrRef, diffs, onSaved, onCancel }: EditMRPanelProps) {
  const editable = editableFiles(diffs);
  const locked = lockedFileCount(diffs);
  const [contents, setContents] = useState<FileContents>(() => initialContents(editable));
  const [message, setMessage] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  const update = useMutation({
    // Both services refuse the commit if the branch moved past the head reviewed here (ADR-0006)
    mutationFn: () => day1Api.approvals.update(mrRef, { files: changedFiles(editable, contents), message, sha: mr.sha }),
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

  const reviewDiff = editDiff(editable, contents);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Edit MR Files</h2>
        <button onClick={onCancel} aria-label="Close editor" className="text-muted-foreground hover:text-foreground transition-colors">
          <X className="h-4 w-4" />
        </button>
      </div>
      {locked > 0 && <LockedNote count={locked} webUrl={mr.web_url} />}
      {saveError !== null && <ProblemList error={saveError} title={editErrorTitle(saveError)} />}
      {editable.length === 0 ? (
        <EmptyState
          icon={FileEdit}
          title="No file in this MR can be edited here"
          description="Only the files a merge request adds can be edited on this page."
          bordered
          data-testid="approval-nothing-editable"
        />
      ) : (
        <FileEditors
          editable={editable}
          contents={contents}
          onChange={(path, text) => setContents((prev) => ({ ...prev, [path]: text }))}
          message={message}
          onMessage={setMessage}
          onReview={() => { setSaveError(null); setReviewOpen(true); }}
        />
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
        onConfirm={() => update.mutate()}
        isPending={update.isPending}
        confirmLabel="Submit Changes"
        pendingLabel="Committing to the MR branch…"
        confirmDisabled={!reviewDiff}
      >
        {!reviewDiff && <p className="text-sm text-muted-foreground italic text-center py-4">Nothing changed.</p>}
      </ReviewDialog>
    </div>
  );
}
