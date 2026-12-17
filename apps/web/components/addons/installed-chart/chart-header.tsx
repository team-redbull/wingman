"use client";

import { ChevronDown, ExternalLink, Layers, Lock, MoreVertical, Package, Pin, Trash2, Unplug } from "lucide-react";
import { addonHref } from "@/lib/day2";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { IntentLink } from "@/components/common/intent-link";
import { FindingsBadge } from "@/components/addons/findings";
import type { InstalledChart } from "@/types/day2";
import type { DestinationRef } from "./installed-chart-card";
import type { InstalledChartState } from "./use-installed-chart";

/** The card's row: the chart and its team, its revision and badges, expand, and its actions. */
export function ChartHeader({
  chart,
  destination,
  isAdmin,
  removeBlock,
  state,
}: {
  chart: InstalledChart;
  destination: DestinationRef;
  isAdmin: boolean;
  /** Why the chart is not removed from here (its cluster's flavor lists it); `null`: it may go. */
  removeBlock: string | null;
  state: InstalledChartState;
}) {
  const { fleetDefault, expanded, setExpanded } = state;
  const hasYamlError = chart.parse_errors.length > 0;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <button
        type="button"
        className="flex min-w-0 flex-1 basis-48 items-center gap-3 text-left"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
            fleetDefault ? "bg-chart-5/15 text-chart-5" : "bg-status-ready/15 text-status-ready",
          )}
        >
          {fleetDefault ? <Layers className="h-4 w-4" /> : <Package className="h-4 w-4" />}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold" title={chart.name}>
            {chart.name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {chart.team}
            {fleetDefault ? " · fleet default" : ""}
          </span>
        </span>
      </button>
      <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
        <span className="max-w-40 truncate rounded-full bg-primary/8 px-2 py-0.5 font-mono text-xs font-medium text-primary" title={`targetRevision ${chart.version}`}>
          {chart.version}
        </span>
        {chart.pinned && (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-status-warning/12 px-2 py-0.5 text-xs font-medium text-status-warning-fg"
            title="Emergency pin: this cluster's folder sets its own targetRevision"
          >
            <Pin className="h-3 w-3" />
            pinned
          </span>
        )}
        {!chart.deploy.auto_sync && (
          <span
            className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
            title="Manual sync: nothing deploys after a merge until someone syncs the app"
          >
            manual sync
          </span>
        )}
        {hasYamlError && (
          <span className="rounded-full bg-status-error/12 px-2 py-0.5 text-xs font-medium text-status-error-fg">YAML error</span>
        )}
        <FindingsBadge findings={chart.warnings} />
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted"
          aria-label={expanded ? "Collapse" : "Expand"}
        >
          <ChevronDown className={cn("h-4 w-4 transition-transform duration-150", expanded && "rotate-180")} />
        </button>
        <Popover>
          <PopoverTrigger className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted" aria-label={`Actions for ${chart.name}`}>
            <MoreVertical className="h-4 w-4" />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-60 p-1">
            {chart.gitlab_url && (
              <a
                href={chart.gitlab_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-muted"
              >
                <ExternalLink className="h-4 w-4" />
                Open folder in GitLab
              </a>
            )}
            {isAdmin && <RemoveAction chart={chart} destination={destination} removeBlock={removeBlock} state={state} />}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

/**
 * The menu's remove: a fleet default's note instead (it is on every destination of its kind), a
 * flavor's add-on disabled with the reason (ADR-0075, point 9), else the button that opens the dialog.
 */
function RemoveAction({
  chart,
  destination,
  removeBlock,
  state,
}: {
  chart: InstalledChart;
  destination: DestinationRef;
  removeBlock: string | null;
  state: InstalledChartState;
}) {
  const label = `Remove from ${destination.kind === "hub" ? "the hub" : "this cluster"}`;
  if (state.fleetDefault)
    return (
      <p className="flex gap-2 px-3 py-2 text-xs text-muted-foreground">
        <Unplug className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          A fleet default is not removed per cluster: it is on every destination of its kind. Its values here are
          edited above; the default itself is on{" "}
          <IntentLink href={addonHref(chart.team, chart.name)} className="font-medium text-primary hover:underline">
            its add-on page
          </IntentLink>
          .
        </span>
      </p>
    );
  if (removeBlock)
    return (
      <div className="px-3 py-2" title={removeBlock} data-testid="remove-blocked">
        <button
          type="button"
          disabled
          aria-describedby={`remove-blocked-${chart.team}-${chart.name}`}
          className="flex w-full cursor-not-allowed items-center gap-2 text-sm text-muted-foreground"
        >
          <Lock className="h-4 w-4" />
          {label}
        </button>
        <p id={`remove-blocked-${chart.team}-${chart.name}`} className="mt-1 text-xs text-muted-foreground">
          {removeBlock}
        </p>
      </div>
    );
  return (
    <button
      type="button"
      onClick={() => state.setRemoveOpen(true)}
      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-destructive hover:bg-destructive/10"
    >
      <Trash2 className="h-4 w-4" />
      {label}
    </button>
  );
}
