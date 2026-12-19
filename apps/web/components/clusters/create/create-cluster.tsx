"use client";

import Link from "next/link";
import { ArrowLeft, CheckCircle2, Eye } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ProvisionRunPanel } from "@/components/clusters/provision-run";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import { cn } from "@/lib/utils";
import { useIsAdmin } from "@/stores/auth-store";
import type { SpecEntry } from "@/types";
import { AddonsSection } from "./addons-section";
import { ClusterDetails } from "./cluster-details";
import { ConfigurationSection } from "./configuration-section";
import { CreateReview } from "./create-review";
import { FormProblems } from "./form-problems";
import { SpecStep } from "./spec-step";
import { useCreateCluster } from "./use-create-cluster";

/** The page's title, and where the person is in the two steps. */
function CreateHeader({ step, selectedSpec }: { step: "spec" | "vars"; selectedSpec: SpecEntry | null }) {
  return (
    <>
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link href="/clusters" className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="Back to clusters">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0">
          <h1
            className="text-2xl font-bold tracking-tight"
            style={{ fontFamily: "var(--font-heading, var(--font-sans))" }}
          >
            New Cluster
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5 truncate">
            {step === "spec" ? "Step 1 of 2 — Choose a spec" : `Step 2 of 2 — Configure "${selectedSpec?.metadata.name}"`}
          </p>
        </div>
      </div>

      {/* Step indicator */}
      <div className="flex items-center gap-2 text-sm">
        <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold",
          step === "spec" ? "bg-primary text-white" : "bg-status-ready text-white")}>
          {step === "spec" ? "1" : <CheckCircle2 className="h-4 w-4" />}
        </span>
        <span className={step === "spec" ? "font-semibold" : "text-muted-foreground"}>Choose Flavor</span>
        <div className="h-px w-8 bg-border" />
        <span className={cn("flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold",
          step === "vars" ? "bg-primary text-white" : "bg-muted text-muted-foreground")}>
          2
        </span>
        <span className={step === "vars" ? "font-semibold" : "text-muted-foreground"}>Configure</span>
      </div>
    </>
  );
}

/** Create a cluster from a flavor: an admin's two steps, then the provision-cluster run it started (ADR-0042). */
export function CreateCluster() {
  const isAdmin = useIsAdmin();
  const flow = useCreateCluster();
  const { step, selectedSpec, submit } = flow;
  // A change freeze over the picked MCE or its site holds the create (ADR-0079)
  const frozen = useFrozen({ site: flow.where.site, mce: flow.placed.mce });

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center py-32 gap-3 text-center">
        <p className="text-lg font-semibold">Insufficient permissions</p>
        <p className="text-sm text-muted-foreground">Your role (viewer) does not have access to create clusters.</p>
        <Link href="/clusters" className={buttonVariants({ variant: "outline", size: "sm" })}>Back to clusters</Link>
      </div>
    );
  }

  // The cluster has no file until the workflow's merge request is merged, so its run is shown here
  if (submit.startedRun) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6 sm:px-6 lg:px-8">
        <ProvisionRunPanel started={submit.startedRun} />
        <div className="flex flex-wrap gap-2">
          <Link href="/clusters" className={buttonVariants({ variant: "outline", size: "sm" })}>Back to clusters</Link>
          <button
            type="button"
            onClick={() => submit.setStartedRun(null)}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Create another cluster
          </button>
        </div>
      </div>
    );
  }

  const pending = submit.previewPending;

  return (
    <div className="p-6 lg:p-8 max-w-3xl mx-auto space-y-6">
      <CreateHeader step={step} selectedSpec={selectedSpec} />

      {/* Step 1: Select spec */}
      {step === "spec" && (
        <SpecStep specs={flow.specs} loading={flow.specsLoading} error={flow.specsError} onSelect={flow.handleSelectSpec} />
      )}

      {/* Step 2: Fill variables */}
      {step === "vars" && selectedSpec && (
        <div className="space-y-6">
          <ClusterDetails selectedSpec={selectedSpec} where={flow.where} placed={flow.placed} name={flow.name} />
          <ConfigurationSection
            selectedSpec={selectedSpec}
            schema={flow.schema}
            schemaLoading={flow.schemaLoading}
            schemaError={flow.schemaError}
            form={flow.form}
            mce={flow.placed.mce}
            chartName={flow.name.chartName}
            formError={submit.formError}
          />
          {selectedSpec.spec.day2.addons.length > 0 && <AddonsSection addons={selectedSpec.spec.day2.addons} state={flow.addons} />}
          {submit.formError && <FormProblems formError={submit.formError} errorRef={submit.errorRef} onReloadSpecs={flow.reloadSpecs} />}

          {/* Actions */}
          <div className="flex gap-3">
            <button onClick={flow.back} className={buttonVariants({ variant: "outline" })}>
              <ArrowLeft className="h-4 w-4 mr-1.5" />Back
            </button>
            <FrozenHint freeze={frozen} testId="review-button-frozen">
              <button
                onClick={flow.handleReview}
                disabled={pending || frozen !== null}
                data-testid="review-button"
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Eye className="h-4 w-4" />
                {pending ? "Rendering preview…" : "Review & Create"}
              </button>
            </FrozenHint>
          </div>
        </div>
      )}

      <CreateReview submit={submit} addons={selectedSpec?.spec.day2.addons ?? []} form={flow.form} />
    </div>
  );
}
