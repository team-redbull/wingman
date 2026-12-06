"use client";

import { ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Sort } from "./model";

export interface CatalogToolbarProps {
  search: string;
  onSearch: (search: string) => void;
  sort: Sort;
  onSort: (sort: Sort) => void;
}

export function CatalogToolbar({ search, onSearch, sort, onSort }: CatalogToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-40 max-w-sm flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search addons or teams..."
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="w-full rounded-lg border bg-card py-2 pl-9 pr-4 text-sm transition-shadow focus:outline-none focus:ring-2 focus:ring-primary/50"
        />
      </div>
      <div className="flex items-center gap-1.5">
        <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
        <div className="flex items-center gap-0.5 rounded-lg border bg-muted/40 p-0.5">
          {(
            [
              ["name-asc", "A→Z"],
              ["name-desc", "Z→A"],
              ["team-asc", "Team"],
            ] as [Sort, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => onSort(v)}
              aria-pressed={sort === v}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                sort === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
