"use client";

import { useState } from "react";
import { ReviewDialog } from "@/components/common/review-dialog";
import { WriteError } from "@/components/addons/file-preview";
import type { InstalledChart } from "@/types/day2";
import type { DestinationRef } from "./installed-chart-card";

export function RemoveDialog({
  open,
  onOpenChange,
  chart,
  destination,
  lastOfTeam,
  isPending,
  onConfirm,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The refused removal, or null. */
  error: unknown;
  chart: InstalledChart;
  destination: DestinationRef;
  lastOfTeam: boolean;
  isPending: boolean;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  const app = chart.deploy.app_name;
  return (
    <ReviewDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setTyped("");
      }}
      title={`Remove ${chart.name} from ${destination.name}`}
      description={`Opens a merge request on ${chart.team}'s repo deleting the chart's folder.`}
      onConfirm={onConfirm}
      isPending={isPending}
      confirmDisabled={typed !== chart.name}
      confirmLabel="Open removal MR"
      confirmVariant="destructive"
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-status-warning/40 bg-status-warning/8 p-3 text-sm" role="note">
          <p className="font-semibold text-status-warning-fg">The workload keeps running.</p>
          <p className="mt-1 text-xs text-foreground/90">
            Deleting the folder deletes the ArgoCD Application <code className="break-all">{app}</code>, but ArgoCD orphans
            what it deployed: {chart.name} stays on {destination.name}. To tear it down, run{" "}
            <code className="break-all rounded bg-muted px-1">argocd app delete {app} --cascade</code> on {chart.deploy.argo}
            &apos;s ArgoCD after the merge (runbook R8). Wingman has no ArgoCD access.
          </p>
        </div>
        <div className="space-y-1 text-xs">
          <p className="text-muted-foreground">Deletes every file under</p>
          <code className="block break-all rounded bg-muted/60 px-2 py-1 font-mono text-[11px]">{chart.path}/</code>
          {lastOfTeam && destination.kind !== "hub" && (
            <p className="text-muted-foreground">
              It is {chart.team}&apos;s last chart folder here, so the MR adds a <code>.gitkeep</code> to keep{" "}
              {destination.name} registered and {chart.team}&apos;s fleet defaults on it managed.
            </p>
          )}
        </div>
        <label className="block space-y-1.5 text-sm">
          <span>
            Type <code className="rounded bg-muted px-1.5 py-0.5 text-destructive">{chart.name}</code> to confirm
          </span>
          <input
            type="text"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={chart.name}
            autoComplete="off"
            className="w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-destructive/50"
          />
        </label>
        <WriteError error={error} />
      </div>
    </ReviewDialog>
  );
}
