"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { FlavorInputsCard } from "@/components/specs/flavor-inputs";
import { rolloutSummary } from "@/lib/rollout";
import type { RolloutStatus, SpecDetail } from "@/types";

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-4 py-2.5 border-b border-border/50 last:border-0">
      <span className="text-sm text-muted-foreground shrink-0 w-32 break-words">{label}</span>
      <span className="text-sm font-medium min-w-0 break-words">{value}</span>
    </div>
  );
}

export interface OverviewTabProps {
  spec: SpecDetail | undefined;
  isLoading: boolean;
  clustersLoading: boolean;
  clustersError: Error | null;
  followers: number;
  /** "3 clusters follow" */
  follow: string;
  rollout: RolloutStatus | undefined;
  onShowClusters: () => void;
}

export function OverviewTab({
  spec, isLoading, clustersLoading, clustersError, followers, follow, rollout, onShowClusters,
}: OverviewTabProps) {
  const rolloutLine = rollout?.version && rollout.clusters.length > 0
    ? rolloutSummary(rollout) || `every cluster is on v${rollout.version}`
    : null;

  return (
    <div className="grid gap-4">
      <div className="bg-card rounded-xl border shadow-sm p-5" data-testid="flavor-metadata">
        <h2 className="text-sm font-semibold mb-3">Metadata</h2>
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8 w-full mb-2" />)
        ) : spec && (
          <>
            <InfoRow label="Name" value={<span className="break-all">{spec.metadata.name}</span>} />
            <InfoRow label="Version" value={
              <span className="rounded-full px-2 py-0.5 text-xs bg-primary/8 text-primary font-medium break-all">
                {spec.metadata.version}
              </span>
            } />
            {spec.metadata.labels && Object.entries(spec.metadata.labels).map(([k, v]) => (
              <InfoRow key={k} label={k} value={v} />
            ))}
            <InfoRow
              label="Clusters"
              value={
                clustersLoading ? (
                  <Skeleton className="h-4 w-28 inline-block" />
                ) : clustersError ? (
                  <span className="text-status-warning-fg font-normal">Could not be checked</span>
                ) : (
                  <button
                    type="button"
                    onClick={onShowClusters}
                    className="hover:text-primary transition-colors"
                    data-testid="flavor-followers"
                  >
                    {followers === 0 ? "None follow it yet" : `${follow} it`}
                  </button>
                )
              }
            />
            {rolloutLine && (
              <InfoRow
                label="Rollout"
                value={
                  <button
                    type="button"
                    onClick={onShowClusters}
                    className="hover:text-primary transition-colors text-left"
                    data-testid="flavor-rollout-summary"
                  >
                    v{rollout!.version}: {rolloutLine}
                    {rollout!.running && <span className="text-muted-foreground font-normal"> · opening merge requests…</span>}
                  </button>
                }
              />
            )}
          </>
        )}
      </div>

      {isLoading ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : spec && <FlavorInputsCard spec={spec} />}

      {spec && spec.spec.day2.addons.length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm p-5">
          <h2 className="text-sm font-semibold mb-3">Addons ({spec.spec.day2.addons.length})</h2>
          <div className="flex flex-wrap gap-2">
            {spec.spec.day2.addons.map((addon) => (
              <div key={`${addon.team}/${addon.name}`} className="rounded-lg border px-3 py-2 text-sm max-w-full">
                <span className="font-medium break-all">{addon.name}</span>
                <span className="text-muted-foreground ml-1.5 text-xs">{addon.team} · {addon.version}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
