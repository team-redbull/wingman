"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** The page while the MR loads: its meta card, then two changed files. */
export function ApprovalSkeleton() {
  return (
    <div className="space-y-6" data-testid="approval-loading">
      {/* The MR meta card: badges, then the five facts */}
      <div className="bg-card rounded-xl border shadow-sm p-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-6 w-20 rounded-full" />
          <Skeleton className="h-6 w-16 rounded-full" />
          <Skeleton className="h-5 w-14 rounded-full" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-14" />
              <Skeleton className="h-4 w-24 max-w-full" />
            </div>
          ))}
        </div>
      </div>
      {/* Changed files: each a path bar over a few diff lines */}
      <div className="space-y-3">
        <Skeleton className="h-4 w-32" />
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="rounded-xl border bg-card shadow-sm overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3">
              <Skeleton className="h-3.5 w-3.5 shrink-0" />
              <Skeleton className="h-4 w-2/3" />
            </div>
            <div className="border-t px-4 py-3 space-y-2">
              {["w-1/2", "w-3/4", "w-2/5", "w-3/5"].map((w) => (
                <Skeleton key={w} className={cn("h-3", w)} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
