"use client";

/**
 * The create form's two requests: the preview the review dialog shows, and
 * the create, which starts the platform's provision-cluster workflow
 * (ADR-0042). A failure is shown above the buttons, with day1's problems at
 * the fields of the form that was sent.
 */

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { day1Api, day1Keys } from "@/lib/api/day1";
import type { FormValues } from "@/components/clusters/dynamic-variable-form";
import type { ClusterPreview, CreateClusterRequest, ProvisionRun, TemplateField } from "@/types";
import { describeFailure, placeFailure, type FormError } from "./model";

export type CreateSubmit = ReturnType<typeof useCreateSubmit>;

export function useCreateSubmit(schema: TemplateField[], formValues: FormValues) {
  const queryClient = useQueryClient();
  const errorRef = useRef<HTMLDivElement>(null);
  const [formError, setFormError] = useState<FormError | null>(null);
  const [reviewed, setReviewed] = useState<{ request: CreateClusterRequest; preview: ClusterPreview } | null>(null);
  // The form's values when it was last sent: day1's problems are about these
  const submitted = useRef<FormValues | null>(null);

  const showError = (error: FormError) => {
    setFormError(error);
    requestAnimationFrame(() => {
      // The first field day1 is about, when there is one; else the list above the submit button
      const field = error.kind === "server" && error.placed
        ? document.querySelector('[data-field-path] [role="alert"]')
        : null;
      (field ?? errorRef.current)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  /** A failed preview or create, with day1's problems placed at the fields of the form that was sent. */
  const showFailure = (error: unknown, what: "preview" | "create") => {
    const placed = placeFailure(error, schema, submitted.current ?? formValues);
    showError({ ...describeFailure(error, what), ...(placed ? { placed } : {}) });
    // Day1 checked the MCE against numbers read now: show the person those numbers too (ADR-0050)
    queryClient.invalidateQueries({ queryKey: day1Keys.placement.all });
  };

  const previewMutation = useMutation({
    mutationFn: (request: CreateClusterRequest) => day1Api.clusters.preview(request),
    onSuccess: (preview, request) => setReviewed({ request, preview }),
    onError: (error) => showFailure(error, "preview"),
  });

  // A create starts the platform's provision-cluster workflow, which opens the merge request (ADR-0042)
  const [startedRun, setStartedRun] = useState<ProvisionRun | null>(null);

  const createMutation = useMutation({
    mutationFn: (request: CreateClusterRequest) => day1Api.clusters.create(request),
    onSuccess: (run) => {
      setReviewed(null);
      toast.success(`provision-cluster started for ${run.cluster}`, {
        description: "The workflow reserves the segment and opens the merge request; follow it here.",
      });
      setStartedRun(run);
    },
    onError: (error) => {
      setReviewed(null);
      showFailure(error, "create");
    },
  });

  /** Ask day1 for the file this request makes; the review dialog opens on it. */
  const preview = (request: CreateClusterRequest) => {
    submitted.current = formValues;
    previewMutation.mutate(request);
  };

  /** Another flavor: no problem shown, none about a form sent. */
  const reset = () => {
    setFormError(null);
    submitted.current = null;
  };

  return {
    errorRef, formError, setFormError, showError, reviewed, setReviewed, reset,
    preview, previewPending: previewMutation.isPending,
    create: () => reviewed && createMutation.mutate(reviewed.request), createPending: createMutation.isPending,
    startedRun, setStartedRun,
  };
}
