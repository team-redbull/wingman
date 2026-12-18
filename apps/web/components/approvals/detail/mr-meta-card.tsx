"use client";

import { GitMerge, GitPullRequest, X, Edit2, Eye, UserX } from "lucide-react";
import { RepoBadge } from "@/components/common/repo-badge";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { cn, formatDate } from "@/lib/utils";
import type { Freeze, MRDetail } from "@/types";
import { stateTone } from "./model";

/** One fact of the MR card, its label over its value; `clip` lets a long value truncate. */
function Fact({ label, clip = false, ...value }: { label: string; clip?: boolean } & React.ComponentProps<"p">) {
  return (
    <div className={clip ? "min-w-0" : undefined}>
      <p className="text-xs text-muted-foreground mb-0.5">{label}</p>
      <p {...value} />
    </div>
  );
}

/** The MR's state, repo, a conflict and its labels. */
function Badges({ mr }: { mr: MRDetail }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", stateTone(mr.state))}>
        {mr.state === "merged" ? <GitMerge className="h-3 w-3" /> : <GitPullRequest className="h-3 w-3" />}
        {mr.state}
      </span>
      <RepoBadge repo={mr.repo} team={mr.team} className="px-2.5 py-1" />
      {mr.has_conflicts === true && (
        <span className="rounded-full px-2.5 py-1 text-xs font-semibold bg-status-error/10 text-status-error">
          Conflicted
        </span>
      )}
      {mr.labels.map((l) => (
        <span key={l} className="rounded-full px-2 py-0.5 text-xs bg-muted text-muted-foreground">{l}</span>
      ))}
    </div>
  );
}

interface ActionsProps {
  isOwnChange: boolean;
  /** A change freeze covering a file it changes: Approve and Edit Files wait for it to end (ADR-0079). */
  frozen: Freeze | null;
  onApprove: () => void;
  onEdit: () => void;
  onReject: () => void;
}

/** Approve (never the requester's own change), edit the files, reject (a freeze never holds a rejection). */
function Actions({ isOwnChange, frozen, onApprove, onEdit, onReject }: ActionsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-3 border-t">
      <FrozenHint freeze={frozen} testId="approve-frozen">
        <button
          onClick={onApprove}
          disabled={isOwnChange || frozen !== null}
          data-testid="approve-open"
          className="inline-flex items-center gap-1.5 rounded-lg bg-status-ready px-3 py-1.5 text-xs font-semibold text-white hover:bg-status-ready/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Eye className="h-3.5 w-3.5" />
          Review & Approve
        </button>
      </FrozenHint>
      <FrozenHint freeze={frozen}>
        <button
          onClick={onEdit}
          disabled={frozen !== null}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Edit2 className="h-3.5 w-3.5" />Edit Files
        </button>
      </FrozenHint>
      <button
        onClick={onReject}
        className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/30 text-destructive px-3 py-1.5 text-xs font-semibold hover:bg-destructive/10 transition-colors"
      >
        <X className="h-3.5 w-3.5" />Reject
      </button>
      {isOwnChange && (
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <UserX className="h-3.5 w-3.5" />You requested this change; another admin approves it.
        </span>
      )}
    </div>
  );
}

export interface MRMetaCardProps extends ActionsProps {
  mr: MRDetail;
  /** An admin's actions on an open MR, hidden while its files are edited. */
  showActions: boolean;
}

/** The MR's badges, its five facts, its description, and an admin's actions. */
export function MRMetaCard({ mr, showActions, ...actions }: MRMetaCardProps) {
  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-3">
      <Badges mr={mr} />
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
        <Fact clip label="Author" className="font-medium truncate">{mr.author.username}</Fact>
        <Fact label={mr.merged_at ? "Merged" : "Created"} className="font-medium">{formatDate(mr.merged_at ?? mr.created_at)}</Fact>
        <Fact clip label="Source branch" className="font-mono text-xs font-medium truncate" title={mr.source_branch}>{mr.source_branch}</Fact>
        <Fact clip label="Target branch" className="font-mono text-xs font-medium truncate">{mr.target_branch}</Fact>
        <Fact label="Head" className="font-mono text-xs font-medium" title={mr.sha}>{mr.sha.slice(0, 8)}</Fact>
      </div>
      {mr.description && (
        <p className="text-sm text-muted-foreground border-t pt-3 whitespace-pre-line break-words">{mr.description}</p>
      )}
      {showActions && <Actions {...actions} />}
    </div>
  );
}
