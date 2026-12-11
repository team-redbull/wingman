"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, GitCommitHorizontal, ChevronDown, ChevronRight } from "lucide-react";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { formatDateTime } from "@/lib/utils";
import { RepoBadge } from "@/components/common/repo-badge";
import type { CommitRecord, FileDiff } from "@/types";
import { RowDiffs } from "./row-diffs";

/** A commit: its title, repo, author and time; a click shows its diff. */
export function CommitRow({ commit }: { commit: CommitRecord }) {
  const [expanded, setExpanded] = useState(false);

  const { data: diffs, isLoading: diffsLoading, error: diffsError } = useQuery<FileDiff[]>({
    queryKey: day1Keys.audit.commitDiff(commit.repo, commit.id),
    queryFn: () => day1Api.audit.commitDiff(commit),
    enabled: expanded,
    staleTime: 300_000,
    retry: 1,
  });

  return (
    <div className="border-b last:border-0">
      <button
        className="flex items-start gap-3 py-3.5 w-full text-left hover:bg-primary/[0.02] transition-colors px-4 -mx-4"
        onClick={() => setExpanded((v) => !v)}
      >
        <GitCommitHorizontal className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-medium truncate">{commit.title}</p>
            <RepoBadge repo={commit.repo} team={commit.team} />
          </div>
          <p className="text-xs text-muted-foreground mt-0.5 font-mono">
            {commit.author_name} · {formatDateTime(commit.authored_date)} · {commit.short_id}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href={commit.web_url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground transition-colors"
            onClick={(e) => e.stopPropagation()}
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          {expanded
            ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
          }
        </div>
      </button>
      {expanded && (
        <RowDiffs loading={diffsLoading} error={diffsError} problemTitle="The commit's diff could not be loaded" diffs={diffs ?? []} />
      )}
    </div>
  );
}
