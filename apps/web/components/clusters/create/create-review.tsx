"use client";

import type { ReactNode } from "react";
import jsYaml from "js-yaml";
import { ReviewDialog } from "@/components/common/review-dialog";
import { GitLabFileList } from "@/components/common/gitlab-file-list";
import { UncheckedInfraEnvs } from "@/components/clusters/unchecked-infra-envs";
import { cn } from "@/lib/utils";
import type { SpecAddon } from "@/types";
import { formatVariableName, summarizeValue } from "./form-values";
import { addonKey, reviewIdentity } from "./model";
import type { ClusterForm } from "./use-cluster-form";
import type { CreateSubmit } from "./use-create-submit";

function SectionTitle({ children }: { children: ReactNode }) {
  return <p className="text-xs font-sans font-semibold text-muted-foreground uppercase tracking-wide mb-2">{children}</p>;
}

/** A label and its value; a long label is cut, a long value wraps unless it is short by nature. */
function Row({ label, value, cutLabel = false, wrap = true }: { label: string; value: ReactNode; cutLabel?: boolean; wrap?: boolean }) {
  return (
    <div className="flex gap-3">
      <span className={cn("text-muted-foreground w-32 shrink-0", cutLabel && "truncate")}>{label}</span>
      <span className={cn("font-medium", wrap && "break-all min-w-0")}>{value}</span>
    </div>
  );
}

/** The flavor's add-ons the cluster file records, each with the override values sent. */
function RequestedAddons({ addons, overrides }: { addons: SpecAddon[]; overrides: Record<string, Record<string, unknown>> }) {
  return (
    <div className="border-t pt-3">
      <SectionTitle>Requested addons ({addons.length})</SectionTitle>
      <div className="space-y-2">
        {addons.map((addon) => {
          const values = overrides[addonKey(addon)];
          return (
            <div key={addonKey(addon)}>
              <Row label={addon.name} value={<>{addon.version} · {addon.team}</>} cutLabel wrap={false} />
              {values ? (
                <pre className="ml-32 mt-1 pl-3 border-l-2 border-primary/20 text-xs text-foreground/80 whitespace-pre-wrap break-all">
                  {jsYaml.dump(values, { lineWidth: 100 }).trimEnd()}
                </pre>
              ) : (
                <p className="ml-32 mt-1 pl-3 border-l-2 border-border text-xs font-sans text-muted-foreground">No override values</p>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs font-sans text-muted-foreground">
        Recorded in the cluster file&apos;s header; installing them is a day2 change.
      </p>
    </div>
  );
}

/** Review dialog: exactly the file the create commits; Confirm sends the request that was previewed. */
export function CreateReview({ submit, addons, form }: { submit: CreateSubmit; addons: SpecAddon[]; form: ClusterForm }) {
  const { reviewed } = submit;
  const variables = Object.entries(reviewed?.request.variables ?? {}).filter(([k]) => k !== "openshift_release_version");
  return (
    <ReviewDialog
      open={reviewed !== null}
      onOpenChange={(open) => { if (!open) submit.setReviewed(null); }}
      title="Review: Create Cluster"
      description="This is the file the provision-cluster workflow receives. It reserves the segment, adds vlanId and dhcp_values, pushes the file on its own branch and opens the merge request; a person merges it."
      onConfirm={submit.create}
      isPending={submit.createPending}
      confirmLabel="Confirm — Start provision-cluster"
    >
      {reviewed && (
        <div className="rounded-lg border bg-muted/30 p-4 space-y-3 text-sm font-mono">
          <UncheckedInfraEnvs nodepools={reviewed.request.variables.nodepools} nodeTypes={form.nodeTypes} zones={form.mceZones} mce={reviewed.request.mce} />
          <div className="space-y-1">
            <SectionTitle>Identity</SectionTitle>
            {reviewIdentity(reviewed.request).map(([label, value]) => <Row key={label} label={label} value={value} />)}
          </div>

          <div className="border-t pt-3 space-y-1">
            <SectionTitle>Flavor</SectionTitle>
            <Row label="Name" value={reviewed.request.spec_name} />
            <Row label="Version" value={reviewed.request.spec_version} wrap={false} />
          </div>

          {variables.length > 0 && (
            <div className="border-t pt-3 space-y-1">
              <SectionTitle>Variables</SectionTitle>
              {variables.map(([k, v]) => <Row key={k} label={formatVariableName(k)} value={summarizeValue(v)} cutLabel />)}
            </div>
          )}

          {addons.length > 0 && <RequestedAddons addons={addons} overrides={reviewed.request.addon_overrides ?? {}} />}

          <GitLabFileList
            groups={[{ label: "Day 1 repo (cluster values file)", files: [{ path: reviewed.preview.path, content: reviewed.preview.yaml }] }]}
          />
        </div>
      )}
    </ReviewDialog>
  );
}
