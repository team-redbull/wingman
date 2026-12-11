"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, FilePlus, FileX, FileEdit } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { YamlDiffViewer } from "@/components/common/yaml-diff-viewer";
import { ProblemList } from "@/components/common/problem-list";
import { cn } from "@/lib/utils";
import { diffLabel } from "@/lib/diff";
import type { FileDiff } from "@/types";

function DiffFileList({ diffs }: { diffs: FileDiff[] }) {
  const [openFiles, setOpenFiles] = useState<Set<number>>(new Set());
  const toggle = (i: number) =>
    setOpenFiles((s) => {
      const next = new Set(s);
      if (!next.delete(i)) next.add(i);
      return next;
    });

  if (diffs.length === 0) {
    return <p className="text-xs text-muted-foreground italic px-6 pb-3">No file changes</p>;
  }

  return (
    <div className="border-t divide-y divide-border/50">
      {diffs.map((diff, i) => {
        const isOpen = openFiles.has(i);
        const badge = diff.new_file
          ? { label: "new", cls: "bg-status-ready/10 text-status-ready-fg", Icon: FilePlus }
          : diff.deleted_file
          ? { label: "deleted", cls: "bg-status-error/10 text-status-error", Icon: FileX }
          : { label: null, cls: "", Icon: FileEdit };
        const filePath = diffLabel(diff);

        return (
          <div key={i}>
            <button
              className="flex items-center gap-2 w-full px-6 py-2 text-left hover:bg-primary/[0.02] transition-colors"
              onClick={() => toggle(i)}
            >
              <badge.Icon className="h-3 w-3 text-muted-foreground shrink-0" />
              <span className="flex-1 text-xs font-mono truncate">{filePath}</span>
              {badge.label && (
                <span className={cn("rounded-full px-1.5 py-0.5 text-xs font-medium shrink-0", badge.cls)}>
                  {badge.label}
                </span>
              )}
              {isOpen
                ? <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
                : <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
              }
            </button>
            {isOpen && diff.diff && (
              <div className="border-t border-border/50">
                <YamlDiffViewer diff={diff.diff} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** An expanded row's diff: loading, why it could not be read, or its files. */
export function RowDiffs({ loading, error, problemTitle, diffs }: { loading: boolean; error: unknown; problemTitle: string; diffs: FileDiff[] }) {
  return (
    <div className="mb-2 -mx-4">
      {loading ? (
        <div className="px-6 pb-3 space-y-1">
          <Skeleton className="h-3 w-48" />
          <Skeleton className="h-3 w-64" />
        </div>
      ) : error ? (
        <div className="px-6 pb-3">
          <ProblemList error={error} title={problemTitle} />
        </div>
      ) : (
        <DiffFileList diffs={diffs} />
      )}
    </div>
  );
}
