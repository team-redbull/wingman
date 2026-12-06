"use client";

import { useId } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { Combobox } from "@/components/ui/combobox";
import { ProblemList } from "@/components/common/problem-list";
import { PLACEMENT_ENVS } from "@/lib/placement";
import { cn } from "@/lib/utils";
import type { Mce, SpecEntry } from "@/types";
import { NameField } from "./name-field";
import { PlacementField } from "./placement-field";
import type { ClusterName } from "./use-cluster-name";
import type { ClusterWhere } from "./use-cluster-where";
import type { McePlacement } from "./use-mce-placement";
import { VersionField } from "./version-field";

function SiteField({ where }: { where: ClusterWhere }) {
  // The visible label names the control
  const siteLabelId = useId();
  const { site, sites, sitesLoading, sitesError, siteOptions, siteChoice, detectedSite } = where;
  return (
    <div className="space-y-1.5 min-w-0">
      <label id={siteLabelId} className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
        Site <span className="text-destructive">*</span>
      </label>
      <Combobox
        size="lg"
        options={siteOptions}
        value={site || null}
        onValueChange={where.chooseSite}
        disabled={sitesLoading || sites.length === 0}
        placeholder={
          sitesLoading ? "Loading sites…"
            : sitesError ? "Sites could not be loaded"
            : sites.length === 0 ? "No sites in the day1 repo"
            : "Select site…"
        }
        searchPlaceholder="Search sites…"
        emptyMessage="No site matches."
        data-testid="site-select"
        aria-labelledby={siteLabelId}
      />
      {!siteChoice && detectedSite && (
        <p className="text-[11px] text-muted-foreground">Detected from the cluster name</p>
      )}
      {Boolean(sitesError) && <ProblemList error={sitesError} title="The sites could not be loaded" />}
    </div>
  );
}

/** With placement: prod or prep, a native radio group (arrow keys move the choice). */
function EnvField({ where }: { where: ClusterWhere }) {
  const envLabelId = useId();
  const { env, envChoice, detectedEnv } = where;
  return (
    <div className="space-y-1.5 min-w-0">
      <span id={envLabelId} className="block text-xs font-medium text-muted-foreground uppercase tracking-wide">
        Environment <span className="text-destructive">*</span>
      </span>
      <div
        role="radiogroup"
        aria-labelledby={envLabelId}
        data-testid="env-select"
        className="grid h-9.5 grid-cols-2 gap-0.5 rounded-lg border border-input p-0.5"
      >
        {PLACEMENT_ENVS.map((value) => (
          <label
            key={value}
            className={cn(
              "flex cursor-pointer items-center justify-center rounded-md text-sm font-medium transition-colors",
              "has-focus-visible:ring-2 has-focus-visible:ring-primary/50",
              env === value ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
            )}
          >
            <input
              type="radio"
              name="cluster-env"
              value={value}
              checked={env === value}
              onChange={() => where.chooseEnv(value)}
              className="sr-only"
            />
            {value === "prod" ? "Prod" : "Prep"}
          </label>
        ))}
      </div>
      {!envChoice && detectedEnv && (
        <p className="text-[11px] text-muted-foreground">Detected from the cluster name</p>
      )}
    </div>
  );
}

/** The site's MCEs that do not follow the convention: Wingman creates no cluster under them. */
function OffConventionNote({ mces, site }: { mces: Mce[]; site: string }) {
  if (mces.length === 0) return null;
  return (
    <p className="text-xs text-muted-foreground flex items-start gap-1.5" data-testid="off-convention-mces">
      <Info className="h-3.5 w-3.5 shrink-0 mt-px" />
      <span className="min-w-0 break-words">
        {mces.map((m) => m.name).join(", ")} {mces.length === 1 ? "does" : "do"} not
        follow ocp4-&lt;env&gt;-mce-{site}-&lt;letter&gt;; Wingman creates clusters only under MCEs that do.
      </span>
    </p>
  );
}

/** What is wrong in the chosen MCE's folder. */
function MceWarnings({ mce }: { mce: Mce | undefined }) {
  if (!mce || (mce.stray_files.length === 0 && mce.problems.length === 0)) return null;
  return (
    <div className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-3.5 py-3 text-xs text-status-warning-fg space-y-1" data-testid="mce-warnings">
      <p className="font-medium flex items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        {mce.name} needs attention
      </p>
      <ul className="list-disc pl-5 space-y-0.5">
        {mce.stray_files.map((f) => (
          <li key={f} className="break-all">
            <span className="font-mono">{f}</span> is in hostedClusters/ but is not a cluster file; it breaks the MCE&apos;s ApplicationSet
          </li>
        ))}
        {mce.problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}
      </ul>
    </div>
  );
}

/** Where the cluster lives, its name and OCP version. */
export function ClusterDetails({ selectedSpec, where, placed, name }: {
  selectedSpec: SpecEntry; where: ClusterWhere; placed: McePlacement; name: ClusterName;
}) {
  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">Cluster Details</h2>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 text-primary text-xs font-medium px-2.5 py-1 border border-primary/20 min-w-0">
          <span className="truncate">{selectedSpec.metadata.name}</span>
          <span className="text-primary/60 shrink-0">{selectedSpec.metadata.version}</span>
        </span>
      </div>
      <div className="space-y-4">
        {/* What the person chooses, in order: site, prod or prep, version; Wingman picks the MCE */}
        <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_minmax(0,1fr)]">
          <SiteField where={where} />
          <EnvField where={where} />
          <VersionField selectedSpec={selectedSpec} where={where} />
        </div>
        {/* The site's MCE folders give the name check and the warnings; the pick does not need them */}
        {Boolean(where.mcesError) && <ProblemList error={where.mcesError} title={`The MCEs of ${where.site} could not be loaded`} />}
        <OffConventionNote mces={where.offConventionMces} site={where.site} />
        <PlacementField where={where} placed={placed} />
        <MceWarnings mce={placed.selectedMce} />
        <NameField selectedSpec={selectedSpec} where={where} placed={placed} name={name} />
      </div>
    </div>
  );
}
