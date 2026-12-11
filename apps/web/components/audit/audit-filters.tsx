"use client";

import { Search, X } from "lucide-react";
import { PageSizePicker } from "@/components/common/pagination";
import type { ListStateApi } from "@/lib/list-state";
import { cn } from "@/lib/utils";
import type { AuditFilterValues, AuditTab } from "./model";

const PAGE_SIZE_OPTIONS = [10, 20, 50];

/**
 * The audit log's filter bar: the search, the repo, the state (on the Merge
 * Requests tab only), Clear while a filter is set, and the page size for the
 * `total` rows the tab shows.
 */
export function AuditFilterBar({ tab, list, total }: { tab: AuditTab; list: ListStateApi<AuditFilterValues>; total: number }) {
  const { search, repo, mrState } = list.filters;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative flex-1 min-w-40 max-w-xs">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
        <input
          type="text"
          placeholder={tab === "commits" ? "Search commits..." : "Search MRs..."}
          value={search}
          onChange={(e) => list.setFilter("search", e.target.value)}
          className="w-full rounded-lg border bg-card pl-8 pr-4 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-shadow"
        />
      </div>

      <div className="flex items-center gap-1.5">
        <span className="text-xs text-muted-foreground font-medium">Repo:</span>
        {(["all", "day1", "specs", "day2"] as const).map((r) => (
          <button
            key={r}
            onClick={() => list.setFilter("repo", r)}
            className={cn(
              "rounded-full px-2.5 py-1 text-xs font-medium transition-all border",
              repo === r
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-card text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
            )}
          >{r === "all" ? "All" : r}</button>
        ))}
      </div>

      {tab === "mrs" && (
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground font-medium">State:</span>
          {(["all", "opened", "merged", "closed"] as const).map((s) => (
            <button
              key={s}
              onClick={() => list.setFilter("mrState", s)}
              className={cn(
                "rounded-full px-2.5 py-1 text-xs font-medium transition-all border capitalize",
                mrState === s
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
              )}
            >{s}</button>
          ))}
        </div>
      )}

      {list.hasActive && (
        <button
          onClick={list.clear}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          <X className="h-3 w-3" />
          Clear
        </button>
      )}

      <PageSizePicker total={total} sizes={PAGE_SIZE_OPTIONS} pageSize={list.pageSize} onPageSize={list.setPageSize} />
    </div>
  );
}
