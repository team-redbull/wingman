"use client";

import { AlertTriangle, Loader2, Radar } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { isNetworkSwap, limitEffect, maxOf, replaceEffect, type PolicyForm } from "@/lib/policies";
import { cn } from "@/lib/utils";
import type { PolicyPreview as Preview } from "@/types";

const SHOWN = 6;

/** The first few names, and how many more. */
function Names({ names, testId }: { names: string[]; testId: string }) {
  if (names.length === 0) return null;
  const more = names.length - SHOWN;
  return (
    <p className="font-mono text-[11px] leading-relaxed text-muted-foreground break-words" data-testid={testId}>
      {names.slice(0, SHOWN).join(" · ")}
      {more > 0 && <span className="font-sans"> · {more} more</span>}
    </p>
  );
}

/**
 * What the form's policy would find if it were saved, read again as it
 * changes (ADR-0076): who is over a limit today, or who still lists what a
 * replacement replaces, and what `mc-files/` says against it. A network
 * replacement says its risk in one line.
 */
export function PolicyPreview({ form, preview, loading, error, editing }: {
  form: PolicyForm;
  preview: Preview | undefined;
  loading: boolean;
  error: unknown;
  editing: boolean;
}) {
  if (error) return <ProblemList error={error} title="The preview could not be read" />;
  const max = maxOf(form);
  const sentence = !preview
    ? "Fill in the policy to see what it finds."
    : preview.kind === "limit" && max !== null
      ? limitEffect(preview, max, form.measure)
      : replaceEffect(preview);
  const names =
    preview?.kind === "limit"
      ? preview.over.map((c) => `${c.name} ${c.count}`)
      : (preview?.on_from ?? []).map((c) => c.cluster);
  return (
    <section
      aria-live="polite"
      className={cn("grid gap-1.5 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm transition-opacity duration-150", loading && "opacity-70")}
      data-testid="policy-preview"
    >
      <p className="flex items-start gap-2">
        {loading ? <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <Radar className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
        <span className="text-pretty" data-testid="policy-preview-effect">{sentence}</span>
      </p>
      <Names names={names} testId="policy-preview-names" />
      {preview && preview.flavors.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid="policy-preview-flavors">
          Flavors that list it: <span className="font-mono">{preview.flavors.join(", ")}</span> · their next version swaps it
        </p>
      )}
      {preview && isNetworkSwap(preview.policy) && (
        <p className="flex items-start gap-1.5 text-xs text-status-warning-fg" data-testid="policy-preview-risk">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          A template that does not fit the NICs leaves nodes without network: Apply on one cluster per hardware type first.
        </p>
      )}
      {preview && preview.exists && !editing && (
        <p className="text-xs text-status-error-fg" data-testid="policy-preview-exists">A policy named {preview.name} exists: edit it instead.</p>
      )}
      {preview && preview.problems.length > 0 && (
        <ul className="grid gap-0.5 text-xs text-status-error-fg" data-testid="policy-preview-problems">
          {preview.problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      )}
    </section>
  );
}
