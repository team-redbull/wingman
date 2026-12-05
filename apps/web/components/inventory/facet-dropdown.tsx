"use client";

import { Check } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownChevron, dropdownTriggerClassName } from "@/components/ui/select";
import type { FacetCount } from "@/lib/inventory/candidate-filter";
import { cn } from "@/lib/utils";

/** `All`, the one picked, or how many. */
function pickedLabel<V extends string>(facets: readonly FacetCount<V>[], picked: readonly V[]): string {
  if (picked.length === 0) return "All";
  if (picked.length === 1) return facets.find((f) => f.value === picked[0])?.label ?? picked[0];
  return `${picked.length} picked`;
}

function Choice({ label, count, checked, onToggle, testId }: { label: string; count: number; checked: boolean; onToggle: () => void; testId: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      data-testid={testId}
      className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent sm:min-h-8"
    >
      <span
        aria-hidden
        className={cn(
          "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
          checked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40 bg-background"
        )}
      >
        {checked && <Check className="size-3" strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
    </button>
  );
}

/**
 * One facet of the server picker as a dropdown (the user, 2026-12-05: the
 * pills took the screen): `Status: All`, the one picked or how many, and in
 * it a checkbox per value with its count, several at once (none: all), and
 * Clear. Shown only when the list holds more than one value.
 */
export function FacetDropdown<V extends string>({
  label,
  facets,
  value,
  onChange,
  testId,
}: {
  label: string;
  facets: readonly FacetCount<V>[];
  value: readonly V[];
  onChange: (next: V[]) => void;
  testId: string;
}) {
  if (facets.length < 2) return null;
  const picked = new Set(value);
  const toggle = (v: V) => onChange(picked.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  const summary = pickedLabel(facets, value);
  return (
    <Popover>
      <PopoverTrigger
        data-size="default"
        data-testid={testId}
        aria-label={`${label}: ${summary}`}
        className={cn(dropdownTriggerClassName, "max-w-full", value.length > 0 && "border-primary/60")}
      >
        <span className="text-muted-foreground">{label}:</span>
        <span className="min-w-0 truncate">{summary}</span>
        <DropdownChevron />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] gap-0 p-0" data-testid={`${testId}-choices`} aria-label={label}>
        <div role="group" aria-label={label} className="max-h-72 overflow-y-auto p-1">
          {facets.map((facet) => (
            <Choice
              key={facet.value}
              label={facet.label}
              count={facet.count}
              checked={picked.has(facet.value)}
              onToggle={() => toggle(facet.value)}
              testId={`${testId}-${facet.value}`}
            />
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 border-t p-1.5">
          <span className="px-2 text-xs text-muted-foreground">{value.length === 0 ? "None picked: all" : `${value.length} picked`}</span>
          <button
            type="button"
            disabled={value.length === 0}
            onClick={() => onChange([])}
            className="rounded-md px-2 py-1 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
          >
            Clear
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
