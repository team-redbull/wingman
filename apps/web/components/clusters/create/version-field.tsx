"use client";

import { useId } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Combobox } from "@/components/ui/combobox";
import { ProblemList } from "@/components/common/problem-list";
import type { SpecEntry } from "@/types";
import { versionPlaceholder } from "./model";
import type { ClusterWhere } from "./use-cluster-where";

/** The releases the env's candidates host, together: only what some MCE there can run (ADR-0034, ADR-0050). */
export function VersionField({ selectedSpec, where }: { selectedSpec: SpecEntry; where: ClusterWhere }) {
  const versionLabelId = useId();
  const {
    site, env, versionsRead, versionsLoading, versionsError, versionOptions, ocpVersion, setOcpChoice,
    presetVersion, presetNotOffered, chosenVersion, versionDefault,
  } = where;
  return (
    <div className="space-y-1.5 min-w-0">
      <label id={versionLabelId} className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
        OpenShift Version <span className="text-destructive">*</span>
      </label>
      <Combobox
        size="lg"
        options={versionOptions}
        value={ocpVersion || null}
        onValueChange={setOcpChoice}
        disabled={!env || versionsLoading || versionOptions.length === 0}
        placeholder={versionPlaceholder(site, env, versionsLoading, Boolean(versionsError), versionOptions.length)}
        searchPlaceholder="Search versions…"
        emptyMessage="No version matches."
        data-testid="ocp-version-select"
        aria-labelledby={versionLabelId}
      />
      {Boolean(versionsError) && (
        <div data-testid="ocp-version-error" className="space-y-1.5">
          <ProblemList error={versionsError} title={`The versions of the ${env} MCEs on ${site} could not be listed`} />
          <button
            type="button"
            onClick={() => void versionsRead.refetch()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            <RotateCcw className="h-3 w-3" aria-hidden />
            Try again
          </button>
        </div>
      )}
      {presetNotOffered && (
        <p className="text-[11px] text-status-warning-fg flex items-start gap-1.5" data-testid="ocp-version-preset-note">
          <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
          <span className="break-words">
            {`Spec ${selectedSpec.metadata.name} presets ${String(presetVersion)}, which no ${env} MCE on ${site} hosts: choose a version they offer.`}
          </span>
        </p>
      )}
      <p className="text-[11px] text-muted-foreground" data-testid="ocp-version-source">
        {chosenVersion === null && versionDefault
          ? `Becomes the file's mastertag; ${versionDefault.source}.`
          : env && site
          ? `Becomes the file's mastertag. The releases the ${env} MCEs on ${site} can host, from the day1 repo's upgrade/ folder.`
          : "Becomes the file's mastertag. Only releases some MCE of the site and environment can host are offered."}
      </p>
    </div>
  );
}
