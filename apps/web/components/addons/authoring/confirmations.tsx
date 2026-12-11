"use client";

import { Checkbox } from "@/components/ui/checkbox";
import type { AuthoringPlan } from "@/types/day2";
import { acknowledgementsOf, nameIn } from "./model";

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
  // A name two destinations share is given as their ids, so the user sees which is which.
  const names = (ids: string[]) => {
    const given = ids.map((id) => nameIn(plan, id));
    return ids.map((id, i) => (given.indexOf(given[i]) !== given.lastIndexOf(given[i]) ? id : given[i])).join(", ");
  };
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
