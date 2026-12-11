"use client";

import { cn } from "@/lib/utils";
import type { AuditTab } from "./model";

export interface AuditTabItem {
  id: AuditTab;
  label: string;
  /** The rows it shows; `null` while they load, or when none could be read. */
  count: number | null;
}

/** Commits and Merge Requests, as line tabs, each with its count. */
export function AuditTabs({ tabs, active, onChange }: { tabs: AuditTabItem[]; active: AuditTab; onChange: (tab: AuditTab) => void }) {
  return (
    <div className="border-b border-border">
      <div className="flex gap-0">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => onChange(tab.id)}
            className={cn(
              "flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-all",
              active === tab.id
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            )}
          >
            {tab.label}
            {tab.count !== null && (
              <span className={cn(
                "rounded-full px-1.5 py-0.5 text-xs tabular-nums",
                active === tab.id
                  ? "bg-primary/10 text-primary"
                  : "bg-muted text-muted-foreground"
              )}>
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
