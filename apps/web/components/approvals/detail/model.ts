/**
 * A merge request's page (components/approvals/detail/): its pure logic. The
 * page (mr-detail.tsx) holds the sections, use-mr-detail.ts the read, the
 * approve and reject, and what is open.
 */

import { isApiError } from "@/lib/api-client";
import { computeLineDiff } from "@/lib/diff";
import { writeErrorTitle } from "@/lib/write-errors";
import type { FileDiff, MRDetail, UpdateMRFile } from "@/types";

/** 409 REVISION_CONFLICT on approve or edit: the head is not the one reviewed. */
export const BRANCH_MOVED =
  "The branch moved since you loaded this MR (CI or a platform workflow pushed to it). Nothing was merged. Reload and review the new diff again.";

/** The heading over a failed read of the MR. */
export function loadErrorTitle(error: unknown): string {
  return isApiError(error, 404) ? "This merge request does not exist or is not a Wingman MR" : "The merge request could not be loaded";
}

/** The heading over a refused approve or reject; a moved branch is a reload instead (BRANCH_MOVED). */
export function actionErrorTitle(error: unknown): string {
  if (isApiError(error, "SELF_APPROVAL")) return "You requested this change, so another admin must approve it.";
  if (isApiError(error, "NOT_MERGEABLE")) return "GitLab cannot merge this MR right now";
  return writeErrorTitle(error, "The action failed");
}

/** The heading over a refused edit: a moved branch says so, since nothing was committed. */
export function editErrorTitle(error: unknown): string {
  return isApiError(error, "REVISION_CONFLICT") ? BRANCH_MOVED : writeErrorTitle(error, "The edit was refused");
}

/** The state badge's colours. */
export function stateTone(state: MRDetail["state"]): string {
  if (state === "merged") return "text-chart-5 bg-chart-5/10";
  if (state === "closed") return "text-status-error bg-status-error/10";
  return "text-status-ready bg-status-ready/10";
}

/** The requester may not approve their own change: another admin does. */
export function isOwnChange(mr: MRDetail | undefined, username: string | undefined): boolean {
  return Boolean(mr && username && mr.author.username === username);
}

/** A file's badge in the changed files: new, deleted or renamed; `null` for a changed one. */
export function fileBadge(diff: FileDiff): { label: string; cls: string } | null {
  if (diff.new_file) return { label: "new", cls: "bg-status-ready/10 text-status-ready-fg" };
  if (diff.deleted_file) return { label: "deleted", cls: "bg-status-error/10 text-status-error" };
  if (diff.renamed_file) return { label: "renamed", cls: "bg-status-warning/10 text-status-warning-fg" };
  return null;
}

/**
 * A new file's diff is its whole content. A changed file's diff holds only
 * hunks, so rebuilding it from the diff would drop every line outside them:
 * only files the MR adds are editable here.
 */
export function newFileContent(d: FileDiff): string {
  const body = d.diff.split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .map((l) => l.slice(1))
    .join("\n");
  return d.diff.includes("\\ No newline at end of file") ? body : `${body}\n`;
}

/** The files the edit panel offers: those the MR adds, with a diff to rebuild them from. */
export function editableFiles(diffs: FileDiff[]): FileDiff[] {
  return diffs.filter((d) => d.new_file && d.diff);
}

/** The files the MR changes (not adds or deletes): editable only in GitLab. */
export function lockedFileCount(diffs: FileDiff[]): number {
  return diffs.filter((d) => !d.deleted_file && !d.new_file).length;
}

/** Each editable file's text, keyed by path. */
export type FileContents = Record<string, string>;

/** Each editable file as the MR adds it: what the editor starts from. */
export function initialContents(editable: FileDiff[]): FileContents {
  return Object.fromEntries(editable.map((d) => [d.new_path, newFileContent(d)]));
}

/** The files the edit commits: only those whose text changed. */
export function changedFiles(editable: FileDiff[], contents: FileContents): UpdateMRFile[] {
  return editable
    .filter((d) => contents[d.new_path] !== newFileContent(d))
    .map((d) => ({ path: d.new_path, content: contents[d.new_path] ?? "" }));
}

/** One diff of every edited file, for the review dialog; empty when nothing changed. */
export function editDiff(editable: FileDiff[], contents: FileContents): string {
  return editable
    .map((d) => {
      const fileDiff = computeLineDiff(newFileContent(d), contents[d.new_path] ?? "");
      if (!fileDiff) return null;
      return `--- a/${d.new_path}\n+++ b/${d.new_path}\n${fileDiff.split("\n").slice(2).join("\n")}`;
    })
    .filter(Boolean)
    .join("\n\n");
}
