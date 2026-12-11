"use client";

import { ExternalLink } from "lucide-react";
import { RepoBadge } from "@/components/common/repo-badge";
import { ApprovalLink, WorkflowBadge } from "@/components/common/workflow-mr";
import { formatDate } from "@/lib/utils";
import type { MRDetail } from "@/types";

/**
 * A merge request waiting for a review: its title (to its review page, or to
 * GitLab for a workflow's), marks and labels, repo, author ("you" for
 * `username`'s own), date and GitLab link.
 */
export function ApprovalRow({ mr, username }: { mr: MRDetail; username: string | undefined }) {
  return (
    <tr className="hover:bg-primary/[0.03] transition-colors">
      <td className="px-4 py-3">
        <div className="flex items-center gap-2 flex-wrap">
          <ApprovalLink
            mr={mr}
            className="font-semibold text-foreground hover:text-primary transition-colors break-words"
          >
            {mr.title}
          </ApprovalLink>
          <WorkflowBadge mr={mr} />
          {mr.has_conflicts === true && (
            <span className="rounded-full px-2 py-0.5 text-xs font-medium bg-status-error/10 text-status-error">
              Conflicted
            </span>
          )}
        </div>
        {mr.opened_by_workflow && (
          <p className="mt-1 text-xs text-muted-foreground">Review and merge it in GitLab.</p>
        )}
        {mr.labels.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1">
            {mr.labels.map((label) => (
              <span key={label} className="rounded-full px-2 py-0.5 text-xs bg-muted text-muted-foreground">
                {label}
              </span>
            ))}
          </div>
        )}
      </td>
      <td className="px-4 py-3">
        <RepoBadge repo={mr.repo} team={mr.team} />
      </td>
      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
        {mr.author.username}
        {mr.author.username === username && (
          <span className="ml-1.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium bg-muted text-muted-foreground" title="You requested this change; another admin approves it">
            you
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-muted-foreground">
        {formatDate(mr.created_at)}
      </td>
      <td className="px-4 py-3">
        <a
          href={mr.web_url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground transition-colors"
          title="Open in GitLab"
        >
          <ExternalLink className="h-4 w-4" />
        </a>
      </td>
    </tr>
  );
}
