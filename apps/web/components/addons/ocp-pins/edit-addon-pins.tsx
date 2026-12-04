"use client";

import { useId, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronRight, RotateCcw, Trash2 } from "lucide-react";
import { chartRevisions, problemOf } from "@/lib/day2";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { PinFields } from "@/components/addons/ocp-pins/pin-fields";
import { NewAddonPins } from "@/components/addons/ocp-pins/new-addon-pins";
import { reachAt, sortedPins } from "@/components/addons/ocp-pins/model";
import { existingDraft, pinsSummary, withExisting, type ExistingPinDraft, type PinsEdit } from "@/components/addons/ocp-pins/edit-model";
import type { AddonDetail, AddonOcpVersion, CatalogEntry } from "@/types/day2";

const small = cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-7 gap-1.5");

function reachText(n: number): string {
  return n === 0 ? "no destination runs it yet" : `${n} destination${n === 1 ? "" : "s"}`;
}

/** One pin the add-on has: its revision and values edited in place, or removed in this MR (undo-able). */
function ExistingPin({
  entry,
  detail,
  pin,
  draft,
  onChange,
}: {
  entry: CatalogEntry;
  detail: AddonDetail;
  pin: AddonOcpVersion;
  draft: ExistingPinDraft;
  onChange: (draft: ExistingPinDraft) => void;
}) {
  const reach = reachAt(detail, pin.version);
  return (
    <li
      role="group"
      aria-label={`OCP ${pin.version}`}
      data-testid={`edit-pin-${pin.version}`}
      className={cn("space-y-3 rounded-lg border p-3", draft.removed && "border-dashed bg-muted/30")}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className={cn("font-semibold", draft.removed && "text-muted-foreground line-through")}>OCP {pin.version}</span>
        <span className="text-muted-foreground">{reachText(reach)}</span>
        {draft.removed && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] text-destructive">removed</span>}
        <button
          type="button"
          className={cn(small, "ml-auto")}
          onClick={() => onChange({ ...draft, removed: !draft.removed })}
          aria-label={draft.removed ? `Keep the pin for OCP ${pin.version}` : `Remove the pin for OCP ${pin.version}`}
        >
          {draft.removed ? <RotateCcw className="h-3 w-3" aria-hidden /> : <Trash2 className="h-3 w-3" aria-hidden />}
          {draft.removed ? "Undo" : "Remove"}
        </button>
      </div>
      {draft.removed && (
        <p className="text-xs text-muted-foreground" data-testid={`edit-pin-${pin.version}-removed`}>
          Its folder goes in this merge request
          {reach === 0
            ? "."
            : `: ${reachText(reach)} at OCP ${pin.version} ${reach === 1 ? "goes" : "go"} back to the add-on's revision and its Sig values.`}
        </p>
      )}
      {/* Hidden, not unmounted, while removed: Undo gives back what was typed. */}
      <div hidden={draft.removed}>
        <PinFields
          chart={detail.name}
          draft={draft}
          onChange={(next) => onChange({ ...next, removed: false })}
          versionFixed
          hideVersion
          taken={[]}
          suggestions={[]}
          revisions={chartRevisions(entry, pin.target_revision ?? undefined)}
          revisionHelp={
            pin.target_revision
              ? "A branch of the chart repo. To stop pinning one, remove the pin."
              : "This pin holds values only: give a revision to pin one too, or leave it empty."
          }
        />
      </div>
    </li>
  );
}

function PinsBody({ entry, detail, edit, onChange }: { entry: CatalogEntry; detail: UseQueryResult<AddonDetail>; edit: PinsEdit; onChange: (edit: PinsEdit) => void }) {
  if (detail.isPending) return <Skeleton className="h-16 rounded-lg" data-testid="edit-pins-loading" />;
  if (!detail.data) {
    return (
      <p className="text-xs text-destructive" role="alert">
        The pins could not be read ({problemOf(detail.error).detail ?? "no answer"}): the rest of the add-on can still be changed.
      </p>
    );
  }
  const data = detail.data;
  const pins = sortedPins(data.ocp_versions);
  return (
    <>
      {pins.length > 0 && (
        <ul className="space-y-2" aria-label="The add-on's pins">
          {pins.map((pin) => (
            <ExistingPin
              key={pin.version}
              entry={entry}
              detail={data}
              pin={pin}
              draft={existingDraft(edit, pin)}
              onChange={(draft) => onChange(withExisting(edit, pin.version, draft))}
            />
          ))}
        </ul>
      )}
      <NewAddonPins
        team={entry.team}
        chart={entry.name}
        rows={edit.added}
        onChange={(added) => onChange({ ...edit, added })}
        taken={pins.map((p) => p.version)}
        revisions={chartRevisions(entry)}
        label="New pin"
        addLabel="Add an OCP version"
      />
    </>
  );
}

/**
 * Edit add-on's OCP versions (ADR-0043's 2026-12-04 amendment): the add-on's
 * pins, `operators/<chart>/ocp-versions/<version>/`, each one's revision and
 * values edited in place or the pin removed, and new ones added, all in the
 * edit's one merge request. The pins come from the add-on's read (shared
 * with its page); collapsed, the section says them in one line.
 */
export function EditAddonPins({
  entry,
  detail,
  edit,
  onChange,
}: {
  entry: CatalogEntry;
  detail: UseQueryResult<AddonDetail>;
  edit: PinsEdit;
  onChange: (edit: PinsEdit) => void;
}) {
  const [open, setOpen] = useState(true);
  const titleId = useId();
  const lineId = useId();
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      render={<section aria-labelledby={titleId} className="space-y-2 rounded-lg border p-3" data-testid="edit-addon-pins" />}
    >
      <div className="flex items-start gap-2">
        <CollapsibleTrigger aria-describedby={lineId} className="group flex items-center gap-1.5 rounded text-left">
          <ChevronRight
            aria-hidden
            className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 group-hover:text-foreground", open && "rotate-90")}
          />
          <span id={titleId} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            OCP versions
          </span>
        </CollapsibleTrigger>
        <p id={lineId} className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground" data-testid="edit-pins-summary">
          {detail.data ? pinsSummary(detail.data.ocp_versions, edit) : ""}
        </p>
      </div>
      <CollapsiblePanel>
        <div className="space-y-3 pt-1">
          <p className="text-xs text-muted-foreground">
            <code>operators/{entry.name}/ocp-versions/&lt;version&gt;/</code>: a destination at exactly that OpenShift version gets
            its revision and values. What changes here goes in this merge request.
          </p>
          <PinsBody entry={entry} detail={detail} edit={edit} onChange={onChange} />
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
