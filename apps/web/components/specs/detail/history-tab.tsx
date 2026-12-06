"use client";

import { ExternalLink, GitCommitHorizontal } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState } from "@/components/common/empty-state";
import { cn, formatDate } from "@/lib/utils";
import type { SpecCommit } from "@/types";
import { fileHeading, type Read } from "./model";

const HEADING = "text-xs font-semibold text-muted-foreground uppercase tracking-wide";

function CommitButton({ commit, selected, onSelect }: { commit: SpecCommit; selected: boolean; onSelect: () => void }) {
  return (
    <button
      onClick={onSelect}
      className={cn(
        "w-full text-left px-4 py-3 transition-colors hover:bg-primary/[0.03]",
        selected && "bg-primary/[0.06] border-l-2 border-l-primary"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-mono text-muted-foreground">
          <GitCommitHorizontal className="h-3 w-3 shrink-0" />
          <span>{commit.short_sha}</span>
        </div>
        <a
          href={commit.web_url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-muted-foreground hover:text-primary transition-colors shrink-0"
          title="Open in GitLab"
        >
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
      <p className="text-xs font-medium mt-1 line-clamp-2 leading-snug">{commit.message}</p>
      <div className="flex items-center gap-1 mt-1.5 text-xs text-muted-foreground">
        <span>{commit.author}</span>
        <span>·</span>
        <span>{formatDate(commit.date)}</span>
      </div>
    </button>
  );
}

interface CommitListProps {
  history: Read<SpecCommit[]>;
  selectedSha: string | null;
  onSelect: (sha: string) => void;
}

function CommitList({ history: { data: commits, isLoading, error }, selectedSha, onSelect }: CommitListProps) {
  if (isLoading) {
    return (
      <div className="p-4 space-y-3">
        {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-4">
        <ProblemList error={error} title="The flavor's history could not be loaded" />
      </div>
    );
  }
  if (commits?.length === 0) {
    return (
      <EmptyState
        icon={GitCommitHorizontal}
        title="No history yet"
        description="No commit in the specs repo has changed this flavor's file."
        data-testid="spec-history-empty"
      />
    );
  }
  return (
    <div className="divide-y divide-border">
      {commits?.map((commit) => (
        <CommitButton key={commit.sha} commit={commit} selected={selectedSha === commit.sha} onSelect={() => onSelect(commit.sha)} />
      ))}
    </div>
  );
}

/** The flavor file at the picked commit. */
function FileAtCommit({ selectedSha, file: { data, isLoading, error } }: { selectedSha: string | null; file: Read<string> }) {
  if (!selectedSha) {
    return (
      <p className="text-sm text-muted-foreground text-center py-12">
        Select a commit to view the flavor at that point in time.
      </p>
    );
  }
  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 12 }).map((_, i) => <Skeleton key={i} className="h-4 w-full" />)}
      </div>
    );
  }
  if (error) return <ProblemList error={error} title="The flavor at this commit could not be loaded" />;
  return (
    <pre className="text-xs font-mono text-zinc-300 bg-zinc-950 rounded-lg p-4 overflow-auto leading-5 whitespace-pre-wrap">
      {data}
    </pre>
  );
}

export interface HistoryTabProps {
  history: Read<SpecCommit[]>;
  selectedSha: string | null;
  onSelect: (sha: string) => void;
  /** The flavor file at `selectedSha`. */
  atSha: Read<string>;
}

/** The commits that changed the flavor's file, and the file at the one picked. */
export function HistoryTab({ history, selectedSha, onSelect, atSha }: HistoryTabProps) {
  return (
    <div className="flex flex-col md:flex-row gap-4 min-h-[400px]">
      <div className="md:w-80 shrink-0 bg-card rounded-xl border shadow-sm overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b bg-muted/30">
          <h2 className={HEADING}>Commits</h2>
        </div>
        <div className="overflow-y-auto flex-1">
          <CommitList history={history} selectedSha={selectedSha} onSelect={onSelect} />
        </div>
      </div>

      <div className="flex-1 min-w-0 bg-card rounded-xl border shadow-sm overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b bg-muted/30 flex items-center justify-between">
          <h2 className={HEADING}>{fileHeading(selectedSha, history.data)}</h2>
          {selectedSha && <span className="text-xs text-muted-foreground font-mono">{selectedSha.slice(0, 8)}</span>}
        </div>
        <div className="flex-1 overflow-auto p-4">
          <FileAtCommit selectedSha={selectedSha} file={atSha} />
        </div>
      </div>
    </div>
  );
}
