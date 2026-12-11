"use client";

import { Checkbox } from "@/components/ui/checkbox";
import type { AuthoringPlan } from "@/types/day2";
import { acknowledgementsOf, namesIn } from "./model";

/** The checkboxes that stand between a plan and its MR: one for the orphans, one for the changed apps. */
export function Confirmations({
  plan,
  orphans,
  onOrphansChange,
  changes,
  onChangesChange,
}: {
  plan: AuthoringPlan;
  orphans: boolean;
  onOrphansChange: (on: boolean) => void;
  changes: boolean;
  onChangesChange: (on: boolean) => void;
}) {
  const ack = acknowledgementsOf(plan);
  if (ack.removed.length === 0 && ack.changed.length === 0) return null;
  const names = (ids: string[]) => namesIn(plan, ids);
  return (
    <div className="space-y-2" data-testid="plan-confirmations">
      {ack.removed.length > 0 && (
        <label className="flex items-start gap-2 rounded-lg border border-status-error/40 bg-status-error/5 p-3 text-xs font-medium">
          <Checkbox checked={orphans} onCheckedChange={onOrphansChange} className="mt-px" />
          <span>
            {ack.removed.length === 1
              ? `Delete the Application on ${names(ack.removed)} and leave its workload running, unmanaged`
              : `Delete the Applications on ${names(ack.removed)} and leave their workloads running, unmanaged`}
          </span>
        </label>
      )}
      {ack.changed.length > 0 && (
        <label className="flex items-start gap-2 rounded-lg border border-status-warning/40 bg-status-warning/5 p-3 text-xs font-medium">
          <Checkbox checked={changes} onCheckedChange={onChangesChange} className="mt-px" />
          <span>
            {ack.changed.length === 1
              ? `I understand the app on ${names(ack.changed)} changes as listed`
              : `I understand the apps on these ${ack.changed.length} destinations change as listed: ${names(ack.changed)}`}
          </span>
        </label>
      )}
    </div>
  );
}
