"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, GitPullRequest, ChevronDown, ChevronRight, Eye } from "lucide-react";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { approvalHref, mrKey, mrRef } from "@/lib/approvals";
import { cn, formatDateTime } from "@/lib/utils";
import { RepoBadge } from "@/components/common/repo-badge";
import type { ApprovalDetail, MRDetail } from "@/types";
import { RowDiffs } from "./row-diffs";

/** An MR's state colours: merged purple, closed red, opened (or locked) green. */
function stateTone(state: MRDetail["state"]): { text: string; bg: string } {
  if (state === "merged") return { text: "text-chart-5 dark:text-[#c084fc]", bg: "bg-chart-5/15" };
  if (state === "closed") return { text: "text-status-error dark:text-[#f87171]", bg: "bg-status-error/15" };
  return { text: "text-status-ready", bg: "bg-status-ready/15" };
}

/** A merge request: its title, repo, state, author and time; a click shows its diff. */
export function MRRow({ mr }: { mr: MRDetail }) {
  const [expanded, setExpanded] = useState(false);

  const { text: stateColor, bg: stateBg } = stateTone(mr.state);

  const { data: detail, isLoading: detailLoading, error: detailError } = useQuery<ApprovalDetail>({
    queryKey: day1Keys.audit.mrDiff(mrKey(mr)),
    queryFn: () => day1Api.approvals.detail(mrRef(mr)),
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
        <GitPullRequest className={cn("h-4 w-4 mt-0.5 shrink-0", stateColor)} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-medium truncate">{mr.title}</p>
            <RepoBadge repo={mr.repo} team={mr.team} />
            <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", stateBg, stateColor)}>
              {mr.state}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {mr.author.username} · {formatDateTime(mr.created_at)}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {mr.state === "opened" && (
            <Link
              href={approvalHref(mr)}
              className="text-muted-foreground hover:text-foreground transition-colors"
              title="Review in Wingman"
              onClick={(e) => e.stopPropagation()}
            >
              <Eye className="h-3.5 w-3.5" />
            </Link>
          )}
          <a
            href={mr.web_url}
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
        <RowDiffs loading={detailLoading} error={detailError} problemTitle="The merge request's diff could not be loaded" diffs={detail?.diffs ?? []} />
      )}
    </div>
  );
}
