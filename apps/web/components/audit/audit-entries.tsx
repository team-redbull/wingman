"use client";

import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * A tab's list: placeholders while it loads, its page of `rows`, else
 * `noMatches` when the filters hide every entry (`anyAtAll`) and `empty`
 * when there is none.
 */
export function AuditEntries({
  loading,
  rows,
  anyAtAll,
  noMatches,
  empty,
}: {
  loading: boolean;
  rows: ReactNode[];
  anyAtAll: boolean;
  noMatches: ReactNode;
  empty: ReactNode;
}) {
  return (
    <div className="bg-card rounded-xl border shadow-sm px-4 py-1">
      {loading
        ? Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="py-3.5 border-b last:border-0">
              <Skeleton className="h-4 w-3/4 mb-1.5" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          ))
        : rows.length > 0
        ? rows
        : anyAtAll
        ? noMatches
        : empty}
    </div>
  );
}
