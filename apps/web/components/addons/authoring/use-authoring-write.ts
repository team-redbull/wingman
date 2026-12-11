"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { AuthoringCall } from "@/lib/api/day2";
import { isPlanChanged, problemOf } from "@/lib/day2";
import type { AuthoringChange, AuthoringPlan } from "@/types/day2";
import { acknowledgementsOf } from "./model";

/**
 * An authoring write in two steps (ADR-0043, ADR-0053): the body's dry run
 * (`?dry_run=true`: every check, nothing opened), shown for review, then the
 * same body for real with `confirm_changes` (the dry run's
 * `needs_confirmation`, once the user ticked it) and `expected_digest` (the
 * dry run's `digest`). When the repo moved since the preview, the service
 * refuses with `plan-changed`: the hook previews again and shows the new plan,
 * never submitting one the user has not seen.
 */
export function useAuthoringWrite<B extends object>({
  call,
  onOpened,
}: {
  /** The write's dry run and the write itself (`day2Api.authoring`). */
  call: AuthoringCall<B>;
  onOpened: (change: AuthoringChange) => void;
}) {
  const [reviewing, setReviewing] = useState(false);
  const [plan, setPlan] = useState<AuthoringPlan | null>(null);
  const [sent, setSent] = useState<B | null>(null);
  const [orphans, setOrphans] = useState(false);
  const [changes, setChanges] = useState(false);
  const [message, setMessage] = useState("");
  const [replanned, setReplanned] = useState(false);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [submitError, setSubmitError] = useState<unknown>(null);

  function show(next: AuthoringPlan, body: B, again: boolean) {
    setPlan(next);
    setSent(body);
    setOrphans(false);
    setChanges(false);
    setReplanned(again);
    setSubmitError(null);
    setReviewing(true);
  }

  const preview = useMutation({
    mutationFn: (payload: B) => call.preview(payload),
    onMutate: () => setPreviewError(null),
    onSuccess: (result, payload) => show(result, payload, false),
    onError: (error) => setPreviewError(error),
  });

  // The repo moved since the preview: the same body, previewed again.
  const replan = useMutation({
    mutationFn: (payload: B) => call.preview(payload),
    onSuccess: (result, payload) => show(result, payload, true),
    onError: (error) => {
      setPlan(null);
      setSubmitError(error);
    },
  });

  const submit = useMutation({
    mutationFn: () => {
      if (!plan || !sent) throw new Error("Preview the change first.");
      const payload: Record<string, unknown> = {
        ...(sent as Record<string, unknown>),
        confirm_changes: plan.needs_confirmation,
        expected_digest: plan.digest ?? null,
      };
      if (message.trim()) payload.message = message.trim();
      return call.open(payload as B);
    },
    onMutate: () => setSubmitError(null),
    onSuccess: (change) => {
      onOpened(change);
      setReviewing(false);
      setPlan(null);
      setSent(null);
      setMessage("");
      setReplanned(false);
    },
    onError: (error) => {
      if (isPlanChanged(problemOf(error)) && sent) replan.mutate(sent);
      else setSubmitError(error);
    },
  });

  const ack = plan ? acknowledgementsOf(plan) : { removed: [], changed: [] };
  const unconfirmed = (ack.removed.length > 0 && !orphans ? 1 : 0) + (ack.changed.length > 0 && !changes ? 1 : 0);

  return {
    plan,
    reviewing,
    replanned,
    replanning: replan.isPending,
    /** Run the dry run of `body` and open the review. */
    preview: (body: B) => preview.mutate(body),
    previewing: preview.isPending,
    previewError,
    clearPreviewError: () => setPreviewError(null),
    submit: () => submit.mutate(),
    submitting: submit.isPending || replan.isPending,
    submitError,
    /** Back to the form: the plan is dropped. */
    closeReview: () => {
      setReviewing(false);
      setSubmitError(null);
      setReplanned(false);
    },
    confirmations: { orphans, setOrphans, changes, setChanges },
    /** How many checkboxes are still to tick. */
    unconfirmed,
    message,
    setMessage,
  };
}

/** A write's review state, whatever its body. */
export type AuthoringWrite = Omit<ReturnType<typeof useAuthoringWrite<object>>, "preview">;
