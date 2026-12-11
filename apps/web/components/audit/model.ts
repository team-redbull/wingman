/**
 * The audit log's filters (audit-log.tsx), as pure functions: the search,
 * the repo and, for merge requests, their state. A state picked on the Merge
 * Requests tab stays set on Commits, where it filters nothing.
 */

import { holdsQuery, searchQuery } from "@/lib/list-state";
import type { CommitRecord, MRDetail } from "@/types";

export type AuditTab = "commits" | "mrs";
export type RepoFilter = "all" | CommitRecord["repo"];
export type MrStateFilter = "all" | "opened" | "merged" | "closed";

export interface AuditFilterValues {
  search: string;
  repo: RepoFilter;
  mrState: MrStateFilter;
}

/** Every filter as Clear leaves it. */
export const UNFILTERED: AuditFilterValues = { search: "", repo: "all", mrState: "all" };

/** The commits of the repo picked whose title, author, short id or team holds the search. */
export function commitsMatching(commits: readonly CommitRecord[], { search, repo }: AuditFilterValues): CommitRecord[] {
  const query = searchQuery(search);
  return commits.filter(
    (c) => (repo === "all" || c.repo === repo) && (query === null || holdsQuery(query, [c.title, c.author_name, c.short_id, c.team ?? ""]))
  );
}

/** The merge requests of the repo and state picked whose title, author or team holds the search. */
export function mrsMatching(mrs: readonly MRDetail[], { search, repo, mrState }: AuditFilterValues): MRDetail[] {
  const query = searchQuery(search);
  return mrs.filter(
    (m) =>
      (repo === "all" || m.repo === repo) &&
      (mrState === "all" || m.state === mrState) &&
      (query === null || holdsQuery(query, [m.title, m.author.username, m.team ?? ""]))
  );
}
