"use client";

import { Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { PinFields } from "@/components/addons/ocp-pins/pin-fields";
import { withNewRow, type PinRow } from "@/components/addons/ocp-pins/model";
import { useTeamVersions } from "@/components/addons/ocp-pins/use-team-versions";

/**
 * New pins, none or more (ADR-0043's 2026-11-25 amendment): a new add-on's,
 * written in its create MR, and those Edit add-on adds (its 2026-12-04
 * amendment). Each one a full OpenShift version, the chart revision there
 * and its values. The versions offered are the ones the team's destinations
 * run, but those pinned already (`taken`, and the other rows').
 */
export function NewAddonPins({
  team,
  chart,
  rows,
  onChange,
  taken = [],
  revisions = [],
  label = "Pin",
  addLabel = "Add a pin",
}: {
  team: string;
  chart: string;
  rows: readonly PinRow[];
  onChange: (rows: PinRow[]) => void;
  /** The versions the add-on has pins for. */
  taken?: readonly string[];
  /** The chart repo's branches, when known. */
  revisions?: readonly string[];
  /** What a row is called: "Pin 1". */
  label?: string;
  addLabel?: string;
}) {
  const suggestions = useTeamVersions(team, [...taken, ...rows.map((r) => r.version.trim())]);
  return (
    <div className="space-y-3">
      {rows.map((row, i) => (
        <div key={row.key} className="space-y-3 rounded-lg border p-3" data-testid={`new-pin-${i}`}>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold">
              {label} {i + 1}
            </span>
            <button
              type="button"
              onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-7 gap-1.5")}
              aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}
            >
              <Trash2 className="h-3 w-3" aria-hidden />
              Remove
            </button>
          </div>
          <PinFields
            chart={chart}
            draft={row}
            onChange={(draft) => onChange(rows.map((r) => (r.key === row.key ? { ...draft, key: row.key } : r)))}
            taken={[...taken, ...rows.filter((r) => r.key !== row.key).map((r) => r.version.trim())]}
            suggestions={suggestions}
            revisions={revisions}
          />
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange(withNewRow(rows))}
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-7 gap-1.5")}
      >
        <Plus className="h-3 w-3" aria-hidden />
        {addLabel}
      </button>
    </div>
  );
}
