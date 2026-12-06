"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, FilePlus, FileX, FileEdit } from "lucide-react";
import { YamlDiffViewer } from "@/components/common/yaml-diff-viewer";
import { diffLabel } from "@/lib/diff";
import { cn } from "@/lib/utils";
import type { FileDiff } from "@/types";

export function FileDiffCard({ diff }: { diff: FileDiff }) {
  const [open, setOpen] = useState(true);

  const badge = diff.new_file
    ? { label: "new", cls: "bg-status-ready/10 text-status-ready-fg" }
    : diff.deleted_file
    ? { label: "deleted", cls: "bg-status-error/10 text-status-error" }
    : diff.renamed_file
    ? { label: "renamed", cls: "bg-status-warning/10 text-status-warning-fg" }
    : null;

  const Icon = diff.new_file ? FilePlus : diff.deleted_file ? FileX : FileEdit;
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
        {open
          ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        }
      </button>
      {open && diff.diff && (
        <div className="border-t">
          <YamlDiffViewer diff={diff.diff} />
        </div>
      )}
      {open && !diff.diff && (
        <p className="px-4 py-3 text-xs text-muted-foreground border-t italic">No diff content</p>
      )}
    </div>
  );
}
