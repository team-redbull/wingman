"use client";

import { useId } from "react";
import { MCEPlacementPanel, PlacementRule } from "@/components/clusters/mce-placement";
import { cn } from "@/lib/utils";
import { OWNER_MADOR, joinWords, placementMissing } from "./model";
import type { ClusterWhere } from "./use-cluster-where";
import type { McePlacement } from "./use-mce-placement";

/** Focus the owner's mador, which placement ranks by. */
const focusOwner = () => {
  const input = document.querySelector<HTMLInputElement>(`[data-testid="owner-input-${OWNER_MADOR}"]`);
  input?.focus();
  input?.scrollIntoView({ behavior: "smooth", block: "center" });
};

/** Wingman's pick for the cluster, and every candidate (ADR-0050), once the three choices are made. */
export function PlacementField({ where, placed }: { where: ClusterWhere; placed: McePlacement }) {
  const mceLabelId = useId();
  const { mador, placement, placementRead, placementPending, placedMce } = placed;
  const missing = placementMissing(where.site, where.env, where.version);
  return (
    <div className="space-y-2 border-t pt-4" data-testid="mce-placement">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="flex items-center gap-0.5">
          <span id={mceLabelId} className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
            MCE
          </span>
          <PlacementRule placement={placement} owner={mador} ranked={Boolean(mador) && placement?.owner === mador} />
        </span>
        {!mador && (
          <button
            type="button"
            onClick={focusOwner}
            data-testid="placement-owner-prompt"
            className="inline-flex min-h-6 items-center text-[11px] text-primary hover:underline"
          >
            Enter the owner&apos;s mador
          </button>
        )}
      </div>
      {missing.length > 0 ? (
        <p data-testid="placement-waiting" className="rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
          Wingman picks the MCE once {joinWords(missing)} {missing.length === 1 ? "is" : "are"} chosen.
        </p>
      ) : (
        <div
          className={cn("transition-opacity motion-reduce:transition-none", placementPending && placement && "opacity-60")}
          aria-busy={placementPending}
        >
          <MCEPlacementPanel
            placement={placement}
            loading={placementRead.isLoading || (!placement && placementPending)}
            error={placementRead.error}
            onRetry={() => void placementRead.refetch()}
            chosen={placedMce}
            onChoose={placed.chooseMce}
            reason={where.overrideReason}
            onReason={where.onReason}
            reasonInvalid={where.reasonMissing}
          />
        </div>
      )}
    </div>
  );
}
