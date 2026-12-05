"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AddMode } from "@/lib/inventory/start";
import { MAX_HEALTH_CHOICES, maxHealthNote } from "@/lib/inventory/waiver";
import type { MaxHealth } from "@/types/inventory";

/**
 * The install's Max health (ADR-0057's second 2026-12-05 amendment): the
 * worst server-scan tier the workflow's `max_health` accepts, `HEALTHY` by
 * default, for a pool draw (each run takes the best tier it finds) or the
 * servers that may be checked. Each level is explained in a line, and what
 * the chosen one does on the tab shown under it.
 */
export function MaxHealthSelect({
  value,
  onChange,
  mode,
  disabled,
}: {
  value: MaxHealth;
  onChange: (tier: MaxHealth) => void;
  mode: AddMode;
  disabled: boolean;
}) {
  const items = MAX_HEALTH_CHOICES.map((choice) => ({ value: choice.tier, label: choice.tier, note: choice.note }));
  return (
    <div className="grid gap-1" data-testid="max-health">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted-foreground">Max health</span>
        <Select value={value} onValueChange={(next) => next && onChange(next as MaxHealth)} items={items} disabled={disabled}>
          <SelectTrigger className="w-36" aria-label="Max health" data-testid="max-health-trigger">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} className="w-72 max-w-[calc(100vw-2rem)]">
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                <span className="flex min-w-0 flex-col py-0.5">
                  <span className="font-mono">{item.label}</span>
                  <span className="text-xs whitespace-normal text-muted-foreground">{item.note}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className={value === "HEALTHY" ? "text-xs text-muted-foreground" : "text-xs text-status-warning-fg"} data-testid="max-health-note">
        {maxHealthNote(value, mode)}
      </p>
    </div>
  );
}
