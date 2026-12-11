/**
 * The Approvals list's filters (approvals-list.tsx), as pure functions: the
 * search and the repo.
 */

import { holdsQuery, searchQuery } from "@/lib/list-state";
import type { MRDetail } from "@/types";

export type RepoFilter = "all" | MRDetail["repo"];

export interface ApprovalFilterValues {
  search: string;
  repo: RepoFilter;
}

/** Every filter as Clear leaves it. */
export const UNFILTERED: ApprovalFilterValues = { search: "", repo: "all" };

/** The merge requests of the repo picked whose title, author, team or a label holds the search. */
export function approvalsMatching(mrs: readonly MRDetail[], { search, repo }: ApprovalFilterValues): MRDetail[] {
  const query = searchQuery(search);
  return mrs.filter(
    (m) => (repo === "all" || m.repo === repo) && (query === null || holdsQuery(query, [m.title, m.author.username, m.team ?? "", ...m.labels]))
  );
}
