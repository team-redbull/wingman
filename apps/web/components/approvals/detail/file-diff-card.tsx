"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, FilePlus, FileX, FileEdit } from "lucide-react";
import { YamlDiffViewer } from "@/components/common/yaml-diff-viewer";
import { diffLabel } from "@/lib/diff";
import { cn } from "@/lib/utils";
import type { FileDiff } from "@/types";
import { fileBadge } from "./model";

/** One changed file: its path and badge, and its diff, open until folded. */
export function FileDiffCard({ diff }: { diff: FileDiff }) {
  const [open, setOpen] = useState(true);
  const badge = fileBadge(diff);
  const Icon = diff.new_file ? FilePlus : diff.deleted_file ? FileX : FileEdit;
  const Chevron = open ? ChevronDown : ChevronRight;
  const filePath = diffLabel(diff);

  return (
    <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
      <button
        className="flex items-center gap-2 w-full px-4 py-3 hover:bg-primary/[0.02] transition-colors text-left"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="flex-1 text-sm font-mono font-medium truncate" title={filePath}>{filePath}</span>
        {badge && (
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium shrink-0", badge.cls)}>
            {badge.label}
          </span>
        )}
        <Chevron className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      </button>
      {open && (diff.diff ? (
        <div className="border-t">
          <YamlDiffViewer diff={diff.diff} />
        </div>
      ) : (
        <p className="px-4 py-3 text-xs text-muted-foreground border-t italic">No diff content</p>
      ))}
    </div>
  );
}
