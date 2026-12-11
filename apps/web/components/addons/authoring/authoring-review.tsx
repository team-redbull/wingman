"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";
import { ReviewDialog } from "@/components/common/review-dialog";
import { MessageField, WriteError } from "@/components/addons/file-preview";
import { Confirmations } from "./confirmations";
import { PlanView } from "./plan-view";
import type { AuthoringWrite } from "./use-authoring-write";

/** The review of an authoring write's plan, and the button that opens its MR. */
export function AuthoringReview({
  write,
  title,
  confirmLabel = "Confirm — Create MR",
  destructive = false,
}: {
  write: AuthoringWrite;
  title: string;
  confirmLabel?: string;
  /** The plan deletes Applications: a red button. */
  destructive?: boolean;
}) {
  const { plan, confirmations: c } = write;
  const removes = Boolean(plan?.impact?.some((i) => i.effect === "removed"));
  return (
    <ReviewDialog
      open={write.reviewing}
      onOpenChange={(next) => {
        if (!next) write.closeReview();
      }}
      title={title}
      description="What the merge request will do, checked by the service with every rule it applies. Nothing is opened until you confirm."
      onConfirm={write.submit}
      isPending={write.submitting}
      confirmDisabled={write.unconfirmed > 0 || !plan}
      confirmLabel={confirmLabel}
      confirmVariant={destructive || removes ? "destructive" : "default"}
      pendingLabel={write.replanning ? "The repo changed since your preview: previewing again…" : undefined}
      size="lg"
    >
      <div className="space-y-4">
        {write.replanned && (
          <p
            role="alert"
            data-testid="plan-changed"
            className="flex items-start gap-2 rounded-lg border border-status-warning/40 bg-status-warning/10 p-3 text-xs font-medium text-status-warning-fg"
          >
            <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              The repo changed since your preview, so nothing was opened. This is the new plan: review it and confirm again.
            </span>
          </p>
        )}
        {plan && <PlanView plan={plan} />}
        {plan && (
          <Confirmations
            plan={plan}
            orphans={c.orphans}
            onOrphansChange={c.setOrphans}
            changes={c.changes}
            onChangesChange={c.setChanges}
          />
        )}
        {plan && write.unconfirmed > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-status-warning-fg" role="status">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
            Tick {write.unconfirmed === 1 ? "the confirmation" : "both confirmations"} to open the merge request.
          </p>
        )}
        <MessageField value={write.message} onChange={write.setMessage} />
        <WriteError error={write.submitError} />
      </div>
    </ReviewDialog>
  );
}
