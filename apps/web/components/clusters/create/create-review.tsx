"use client";

import jsYaml from "js-yaml";
import { ReviewDialog } from "@/components/common/review-dialog";
import { GitLabFileList } from "@/components/common/gitlab-file-list";
import { UncheckedInfraEnvs } from "@/components/clusters/unchecked-infra-envs";
import type { SpecAddon } from "@/types";
import { formatVariableName, summarizeValue } from "./form-values";
import { reviewIdentity } from "./model";
import type { ClusterForm } from "./use-cluster-form";
import type { CreateSubmit } from "./use-create-submit";

/** The flavor's add-ons the cluster file records, each with the override values sent. */
function RequestedAddons({ addons, overrides: reviewedOverrides }: {
  addons: SpecAddon[]; overrides: Record<string, Record<string, unknown>>;
}) {
  return (
    <div className="border-t pt-3">
      <p className="text-xs font-sans font-semibold text-muted-foreground uppercase tracking-wide mb-2">
        Requested addons ({addons.length})
      </p>
      <div className="space-y-2">
        {addons.map((addon) => {
          const addonKey = `${addon.team}/${addon.name}`;
          const overrides = reviewedOverrides[addonKey];
          return (
            <div key={addonKey}>
              <div className="flex gap-3">
                <span className="text-muted-foreground w-32 shrink-0 truncate">{addon.name}</span>
                <span className="font-medium">{addon.version} · {addon.team}</span>
              </div>
              {overrides ? (
                <pre className="ml-32 mt-1 pl-3 border-l-2 border-primary/20 text-xs text-foreground/80 whitespace-pre-wrap break-all">
                  {jsYaml.dump(overrides, { lineWidth: 100 }).trimEnd()}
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

/** Review dialog: exactly the file the create commits, and the request Confirm sends. */
export function CreateReview({ submit, addons, form }: { submit: CreateSubmit; addons: SpecAddon[]; form: ClusterForm }) {
  const { reviewed } = submit;
  // The review dialog shows the request that was previewed, which is what Confirm sends.
  const reviewedOverrides = reviewed?.request.addon_overrides ?? {};
  const reviewedVariables = Object.entries(reviewed?.request.variables ?? {}).filter(
    ([k]) => k !== "openshift_release_version"
  );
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
            <p className="text-xs font-sans font-semibold text-muted-foreground uppercase tracking-wide mb-2">Identity</p>
            {reviewIdentity(reviewed.request).map(([label, value]) => (
              <div key={label} className="flex gap-3">
                <span className="text-muted-foreground w-32 shrink-0">{label}</span>
                <span className="font-medium break-all min-w-0">{value}</span>
              </div>
            ))}
          </div>

          <div className="border-t pt-3 space-y-1">
            <p className="text-xs font-sans font-semibold text-muted-foreground uppercase tracking-wide mb-2">Flavor</p>
            <div className="flex gap-3">
              <span className="text-muted-foreground w-32 shrink-0">Name</span>
              <span className="font-medium break-all min-w-0">{reviewed.request.spec_name}</span>
            </div>
            <div className="flex gap-3">
              <span className="text-muted-foreground w-32 shrink-0">Version</span>
              <span className="font-medium">{reviewed.request.spec_version}</span>
            </div>
          </div>

          {reviewedVariables.length > 0 && (
            <div className="border-t pt-3 space-y-1">
              <p className="text-xs font-sans font-semibold text-muted-foreground uppercase tracking-wide mb-2">Variables</p>
              {reviewedVariables.map(([k, v]) => (
                <div key={k} className="flex gap-3">
                  <span className="text-muted-foreground w-32 shrink-0 truncate">{formatVariableName(k)}</span>
                  <span className="font-medium break-all min-w-0">{summarizeValue(v)}</span>
                </div>
              ))}
            </div>
          )}

          {addons.length > 0 && <RequestedAddons addons={addons} overrides={reviewedOverrides} />}

          <GitLabFileList
            groups={[{ label: "Day 1 repo (cluster values file)", files: [{ path: reviewed.preview.path, content: reviewed.preview.yaml }] }]}
          />
        </div>
      )}
    </ReviewDialog>
  );
}
