"use client";

import { ReviewDialog } from "@/components/common/review-dialog";
import { useFrozen } from "@/components/freezes/use-freezes";
import { destinationTarget, frozenHint } from "@/lib/freezes";
import { FilePreview, MessageField, WriteError } from "@/components/addons/file-preview";
import type { OpenedChanges } from "@/components/addons/change-result";
import type { CatalogEntry, InstalledChart } from "@/types/day2";
import { ChartBody } from "./chart-body";
import { ChartHeader } from "./chart-header";
import { RemoveDialog } from "./remove-dialog";
import { useInstalledChart } from "./use-installed-chart";

export interface DestinationRef {
  id: string;
  name: string;
  kind: string;
}

/**
 * One chart the platform deploys to the destination: what it is, where its
 * values come from, and (for admins) an editor for the one file Wingman
 * writes for it, `override_path`.
 */
export function InstalledChartCard({
  chart,
  destination,
  catalog,
  isAdmin,
  lastOfTeam,
  removeBlock = null,
  onOpened,
  reloadChart,
}: {
  chart: InstalledChart;
  destination: DestinationRef;
  catalog: CatalogEntry | undefined;
  isAdmin: boolean;
  /** Removing it would leave the team no chart folder on the destination. */
  lastOfTeam: boolean;
  /** Why it is not removed from here: the cluster's flavor lists it (ADR-0075); `null`: it may go. */
  removeBlock?: string | null;
  onOpened: (changes: OpenedChanges) => void;
  /** Read the chart again after a conflict; resolves to the latest listing entry. */
  reloadChart: () => Promise<InstalledChart | undefined>;
}) {
  const state = useInstalledChart({ chart, destination, onOpened, reloadChart });
  const { setWriteError, update, remove } = state;
  // A change freeze over the destination holds the removal, with the freeze as the reason (ADR-0079)
  const frozen = useFrozen(destinationTarget(destination.id));
  const blocked = frozen ? frozenHint(frozen) : removeBlock;

  return (
    <>
      <div className="overflow-hidden rounded-xl border bg-card shadow-sm" data-testid={`installed-${chart.team}-${chart.name}`}>
        <ChartHeader chart={chart} destination={destination} isAdmin={isAdmin} removeBlock={blocked} state={state} />
        {state.expanded && <ChartBody chart={chart} destination={destination} catalog={catalog} isAdmin={isAdmin} state={state} />}
      </div>

      <ReviewDialog
        open={state.reviewOpen}
        onOpenChange={(open) => {
          state.setReviewOpen(open);
          setWriteError(null);
        }}
        title={`Update ${chart.name} on ${destination.name}`}
        description={`Opens a merge request on ${chart.team}'s repo. Nothing changes on the cluster until it is merged${chart.deploy.auto_sync ? "" : " and someone syncs the app"}.`}
        onConfirm={() => update.mutate()}
        isPending={update.isPending}
        size="lg"
      >
        <div className="space-y-3">
          {state.planned.map((file) => (
            <FilePreview key={file.path} file={file} />
          ))}
          <MessageField value={state.message} onChange={state.setMessage} />
          <WriteError error={state.writeError} />
        </div>
      </ReviewDialog>

      <RemoveDialog
        open={state.removeOpen}
        onOpenChange={(open) => {
          state.setRemoveOpen(open);
          setWriteError(null);
        }}
        error={state.writeError}
        chart={chart}
        destination={destination}
        lastOfTeam={lastOfTeam}
        isPending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
