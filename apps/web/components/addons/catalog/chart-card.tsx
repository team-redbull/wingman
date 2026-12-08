"use client";

import { useState } from "react";
import { AlertTriangle, Layers, Package, Tag } from "lucide-react";
import { uniqueFindings } from "@/lib/day2";
import { cn, plural } from "@/lib/utils";
import { FindingsBadge } from "@/components/addons/findings";
import { EditAddonDialog } from "@/components/addons/default-dialogs";
import type { CatalogEntry } from "@/types/day2";
import { ChartDialog } from "./chart-dialog";
import { cardCounts, revisionLabel, shortRepoUrl, type TeamWrites } from "./model";

/** The card's face: name and revision, where the chart comes from, its fleet scopes and counts, and its findings. */
function CardFace({ entry }: { entry: CatalogEntry }) {
  const repourl = entry.argocd_metadata.repourl;
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-primary dark:bg-primary/15">
            <Package className="h-4 w-4" />
          </span>
          <h3 className="truncate text-sm font-semibold" title={entry.name}>
            {entry.name}
          </h3>
        </div>
        <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 rounded-full bg-primary/8 px-2 py-0.5 text-xs font-medium text-primary dark:bg-primary/20" title={revisionLabel(entry)}>
          <Tag className="h-2.5 w-2.5 shrink-0" />
          <span className="truncate font-mono">{entry.current_version}</span>
        </span>
      </div>
      <p className="mt-2 truncate text-xs text-muted-foreground" title={repourl || undefined}>
        {repourl ? shortRepoUrl(repourl) : (
          <span className="inline-flex items-center gap-1 text-status-warning-fg">
            <AlertTriangle className="h-3 w-3" />
            No lowercase repourl
          </span>
        )}
      </p>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {entry.fleet_defaults.map((scope) => (
          <span key={scope} className="inline-flex items-center gap-1 rounded-full bg-chart-5/12 px-2 py-0.5 text-xs text-chart-5" title={`A fleet default: deployed to every ${scope} destination`}>
            <Layers className="h-3 w-3" />
            {scope}
          </span>
        ))}
        {entry.ocp_version_pins.length > 0 && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {plural(entry.ocp_version_pins.length, "OCP pin")}
          </span>
        )}
        <span className="text-xs text-muted-foreground">{cardCounts(entry)}</span>
        <span className="ml-auto">
          <FindingsBadge findings={entry.warnings} />
        </span>
      </div>
    </>
  );
}

/** A chart of the catalog: its card opens its dialog, and the dialog's Edit add-on opens the edit. */
export function ChartCard({ entry, writes }: { entry: CatalogEntry; writes: TeamWrites }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const warned = uniqueFindings(entry.warnings).length > 0;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "w-full rounded-xl border bg-card p-4 text-left shadow-sm transition-[box-shadow,border-color,transform] duration-150 hover:border-primary/30 hover:shadow-md active:scale-[0.99]",
          warned && "border-status-warning/40",
        )}
      >
        <CardFace entry={entry} />
      </button>
      <ChartDialog
        entry={entry}
        open={open}
        onOpenChange={setOpen}
        writes={writes}
        onEdit={() => {
          setOpen(false);
          setEditing(true);
        }}
      />
      {editing && (
        <EditAddonDialog
          entry={entry}
          open
          onOpenChange={setEditing}
          readOnlyReason={writes.readOnlyReason}
          onOpened={writes.onOpened}
        />
      )}
    </>
  );
}
