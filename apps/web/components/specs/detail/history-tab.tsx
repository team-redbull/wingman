"use client";

import { ExternalLink, GitCommitHorizontal } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { EmptyState } from "@/components/common/empty-state";
import { cn, formatDate } from "@/lib/utils";
import type { SpecCommit } from "@/types";

export interface HistoryTabProps {
  history: SpecCommit[] | undefined;
  historyLoading: boolean;
  historyError: Error | null;
  selectedSha: string | null;
  onSelect: (sha: string) => void;
  specAtSha: string | undefined;
  specAtShaLoading: boolean;
  specAtShaError: Error | null;
}

export function HistoryTab({
  history, historyLoading, historyError, selectedSha, onSelect, specAtSha, specAtShaLoading, specAtShaError,
}: HistoryTabProps) {
  return (
    <div className="flex flex-col md:flex-row gap-4 min-h-[400px]">
      {/* Commit list */}
      <div className="md:w-80 shrink-0 bg-card rounded-xl border shadow-sm overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b bg-muted/30">
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Commits</h2>
        </div>
        <div className="overflow-y-auto flex-1">
          {historyLoading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : historyError ? (
            <div className="p-4">
              <ProblemList error={historyError} title="The flavor's history could not be loaded" />
            </div>
          ) : history?.length === 0 ? (
            <EmptyState
              icon={GitCommitHorizontal}
              title="No history yet"
              description="No commit in the specs repo has changed this flavor's file."
              data-testid="spec-history-empty"
            />
          ) : (
            <div className="divide-y divide-border">
              {history?.map((commit) => (
                <button
                  key={commit.sha}
                  onClick={() => onSelect(commit.sha)}
                  className={cn(
                    "w-full text-left px-4 py-3 transition-colors hover:bg-primary/[0.03]",
                    selectedSha === commit.sha && "bg-primary/[0.06] border-l-2 border-l-primary"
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
              ))}
            </div>
          )}
        </div>
      </div>

      {/* YAML viewer */}
      <div className="flex-1 min-w-0 bg-card rounded-xl border shadow-sm overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b bg-muted/30 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            {selectedSha
              ? `Flavor at ${history?.find((c) => c.sha === selectedSha)?.short_sha ?? selectedSha.slice(0, 8)}`
              : "Flavor file"}
          </h2>
          {selectedSha && (
            <span className="text-xs text-muted-foreground font-mono">{selectedSha.slice(0, 8)}</span>
          )}
        </div>
        <div className="flex-1 overflow-auto p-4">
          {!selectedSha ? (
            <p className="text-sm text-muted-foreground text-center py-12">
              Select a commit to view the flavor at that point in time.
            </p>
          ) : specAtShaLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 12 }).map((_, i) => (
                <Skeleton key={i} className="h-4 w-full" />
              ))}
            </div>
          ) : specAtShaError ? (
            <ProblemList error={specAtShaError} title="The flavor at this commit could not be loaded" />
          ) : (
            <pre className="text-xs font-mono text-zinc-300 bg-zinc-950 rounded-lg p-4 overflow-auto leading-5 whitespace-pre-wrap">
              {specAtSha}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
