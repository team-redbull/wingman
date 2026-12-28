"use client";

import { useId, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { Segmented } from "@/components/specs/flavor-editor/controls";
import { Combobox } from "@/components/ui/combobox";
import type { ValuesDraft } from "@/lib/mce-values";
import { LIFECYCLES, type Lifecycle } from "@/lib/new-mce";
import { cn } from "@/lib/utils";

/** What Create MCE asks for: the form's state. */
export interface MceInputs {
  site: string | null;
  lifecycle: Lifecycle;
  /** The MCE's `values.yaml`: the MCE it starts from, and its edits. */
  values: ValuesDraft;
}

const LIFECYCLE_OPTIONS = LIFECYCLES.map((value) => ({ value, label: value }));

export function Label({ htmlFor, children, hint }: { htmlFor?: string; children: string; hint?: string }) {
  return (
    <span className="flex min-h-6 items-center gap-1 text-xs font-medium text-muted-foreground">
      {htmlFor ? <label htmlFor={htmlFor}>{children}</label> : <span>{children}</span>}
      {hint && (
        <Hint hint={hint} label={`About ${children}`}>
          <Info aria-hidden className="h-3 w-3" />
        </Hint>
      )}
    </span>
  );
}

export function Problem({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} className="text-xs text-status-error-fg" data-testid="create-mce-problem">{children}</p>;
}

/** What stands where the name will be: its shape until a site is chosen, else why there is none. */
function noName(site: string | null, lifecycle: Lifecycle, mcesRead: boolean): string {
  if (site === null) return `ocp4-${lifecycle}-mce-<site>-<id>`;
  return mcesRead ? `Every letter, a to z, is taken at ${site}.` : "Unknown until the MCEs are read.";
}

/** The name as it will be, or what it still needs. */
function Name({ inputs: { site, lifecycle }, name, problem, mcesRead }: { inputs: MceInputs; name: string | null; problem: string | null; mcesRead: boolean }) {
  const id = useId();
  return (
    <div className="rounded-xl border bg-muted/30 px-3.5 py-2.5">
      <Label hint="ocp4-<lifecycle>-mce-<site>-<id>: the first letter no Customer MCE at the site has, nor one being created.">Name</Label>
      <p className={cn("break-words", name ? "font-mono text-[15px] font-semibold" : "text-sm text-muted-foreground", site === null && "font-mono")} data-testid="create-mce-name">
        {name ?? noName(site, lifecycle, mcesRead)}
      </p>
      {problem && <Problem id={id}>{problem}</Problem>}
      {site !== null && !problem && (
        <p className="mt-0.5 text-xs text-muted-foreground" data-testid="create-mce-profile">
          Its OpenShift version and sizes come from {site}&apos;s profile.
        </p>
      )}
    </div>
  );
}

/**
 * Create MCE's inputs: the site, the lifecycle and the name they make. Another
 * site drops the edited values: they were the first site's (its DNS, its registry).
 */
export function CreateMceFields({
  sites, inputs, onChange, name, mcesRead, nameProblem, disabled,
}: {
  sites: string[];
  inputs: MceInputs;
  onChange: (next: MceInputs) => void;
  name: string | null;
  /** Whether day1's MCEs were read: without them the next free letter is unknown. */
  mcesRead: boolean;
  nameProblem: string | null;
  disabled: boolean;
}) {
  const siteId = useId();
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid min-w-0 content-start gap-1">
          <Label htmlFor={siteId}>Site</Label>
          <Combobox
            id={siteId}
            options={sites.map((site) => ({ value: site, label: site }))}
            value={inputs.site}
            onValueChange={(site) => { if (site !== inputs.site) onChange({ ...inputs, site, values: {} }); }}
            placeholder={sites.length > 0 ? "Choose a site" : "No site in the day1 repo"}
            searchPlaceholder="Search sites…"
            emptyMessage="No site matches."
            disabled={disabled || sites.length === 0}
            aria-label="Site"
            data-testid="create-mce-site"
          />
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <Label>Lifecycle</Label>
          <Segmented
            options={LIFECYCLE_OPTIONS} value={inputs.lifecycle} label="Lifecycle" testId="create-mce-lifecycle" className="w-fit"
            onChange={(lifecycle) => { if (!disabled) onChange({ ...inputs, lifecycle }); }}
          />
        </div>
      </div>
      <Name inputs={inputs} name={name} problem={nameProblem} mcesRead={mcesRead} />
    </div>
  );
}
