"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { FlavorInputsCard } from "@/components/specs/flavor-inputs";
import type { RolloutStatus, SpecCluster, SpecDetail } from "@/types";
import { followText, rolloutLine, type Read } from "./model";

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start gap-4 py-2.5 border-b border-border/50 last:border-0">
      <span className="text-sm text-muted-foreground shrink-0 w-32 break-words">{label}</span>
      <span className="text-sm font-medium min-w-0 break-words">{value}</span>
    </div>
  );
}

/** How many clusters follow the flavor: a link to the Clusters tab, once they are read. */
function Followers({ clusters, onShowClusters }: { clusters: Read<SpecCluster[]>; onShowClusters: () => void }) {
  if (clusters.isLoading) return <Skeleton className="h-4 w-28 inline-block" />;
  if (clusters.error) return <span className="text-status-warning-fg font-normal">Could not be checked</span>;
  const followers = clusters.data?.length ?? 0;
  return (
    <button type="button" onClick={onShowClusters} className="hover:text-primary transition-colors" data-testid="flavor-followers">
      {followers === 0 ? "None follow it yet" : `${followText(followers)} it`}
    </button>
  );
}

interface MetadataProps {
  spec: SpecDetail;
  clusters: Read<SpecCluster[]>;
  rollout: RolloutStatus | undefined;
  onShowClusters: () => void;
}

function Metadata({ spec, clusters, rollout, onShowClusters }: MetadataProps) {
  const line = rolloutLine(rollout);
  return (
    <>
      <InfoRow label="Name" value={<span className="break-all">{spec.metadata.name}</span>} />
      <InfoRow label="Version" value={
        <span className="rounded-full px-2 py-0.5 text-xs bg-primary/8 text-primary font-medium break-all">
          {spec.metadata.version}
        </span>
      } />
      {Object.entries(spec.metadata.labels ?? {}).map(([k, v]) => <InfoRow key={k} label={k} value={v} />)}
      <InfoRow label="Clusters" value={<Followers clusters={clusters} onShowClusters={onShowClusters} />} />
      {line && rollout && (
        <InfoRow
          label="Rollout"
          value={
            <button
              type="button"
              onClick={onShowClusters}
              className="hover:text-primary transition-colors text-left"
              data-testid="flavor-rollout-summary"
            >
              v{rollout.version}: {line}
              {rollout.running && <span className="text-muted-foreground font-normal"> · opening merge requests…</span>}
            </button>
          }
        />
      )}
    </>
  );
}

/** The add-ons the flavor installs; nothing when it has none. */
function Addons({ addons }: { addons: SpecDetail["spec"]["day2"]["addons"] }) {
  if (addons.length === 0) return null;
  return (
    <div className="bg-card rounded-xl border shadow-sm p-5">
      <h2 className="text-sm font-semibold mb-3">Addons ({addons.length})</h2>
      <div className="flex flex-wrap gap-2">
        {addons.map((addon) => (
          <div key={`${addon.team}/${addon.name}`} className="rounded-lg border px-3 py-2 text-sm max-w-full">
            <span className="font-medium break-all">{addon.name}</span>
            <span className="text-muted-foreground ml-1.5 text-xs">{addon.team} · {addon.version}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface OverviewTabProps {
  spec: Read<SpecDetail>;
  clusters: Read<SpecCluster[]>;
  rollout: RolloutStatus | undefined;
  onShowClusters: () => void;
}

/** The flavor's metadata, how many clusters follow it and its rollout, its inputs, and its add-ons. */
export function OverviewTab({ spec: { data: spec, isLoading }, clusters, rollout, onShowClusters }: OverviewTabProps) {
  return (
    <div className="grid gap-4">
      <div className="bg-card rounded-xl border shadow-sm p-5" data-testid="flavor-metadata">
        <h2 className="text-sm font-semibold mb-3">Metadata</h2>
        {isLoading
          ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8 w-full mb-2" />)
          : spec && <Metadata spec={spec} clusters={clusters} rollout={rollout} onShowClusters={onShowClusters} />}
      </div>
      {isLoading ? <Skeleton className="h-48 rounded-xl" /> : spec && <FlavorInputsCard spec={spec} />}
      {spec && <Addons addons={spec.spec.day2.addons} />}
    </div>
  );
}
