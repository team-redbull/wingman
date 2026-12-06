/**
 * A merge request's page (components/approvals/detail/): its pure logic.
 */

import type { FileDiff } from "@/types";

/** 409 REVISION_CONFLICT on approve or edit: the head is not the one reviewed. */
export const BRANCH_MOVED =
  "The branch moved since you loaded this MR (CI or a platform workflow pushed to it). Nothing was merged. Reload and review the new diff again.";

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
