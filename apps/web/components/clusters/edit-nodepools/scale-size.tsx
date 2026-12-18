"use client";

import { cn } from "@/lib/utils";

/** One end of a stepper, its − or its + (`ReplicasStepper`'s size): the number sits where a stepper's does. */
const SLOT = "size-8 shrink-0 pointer-coarse:size-10";

/**
 * An existing NodePool's replicas in its zone's block while the file is
 * edited, read-only: Scale sizes it, on the Nodepools tab outside Edit
 * (ADR-0062 decision 5; ADR-0075's second 2026-12-18 amendment; ADR-0078).
 * One stepper wide, its number in the stepper's column, so a card's numbers
 * line up whether a block steps or not. `refused`: the text changed it (in
 * YAML), which day1 refuses.
 */
export function ScaleSize({ replicas, refused, testId }: {
  /** `null` when the file's is not a whole number. */
  replicas: number | null;
  refused: boolean;
  testId: string;
}) {
  return (
    <span className="inline-flex shrink-0 items-stretch rounded-lg border border-transparent" data-testid={testId}>
      <span className={SLOT} aria-hidden />
      <span
        className={cn("flex w-11 items-center justify-center border-x border-transparent text-sm font-semibold tabular-nums", refused && "text-status-warning-fg")}
        data-testid={`${testId}-value`}
      >
        {replicas ?? "–"}
      </span>
      <span className="sr-only"> replicas</span>
      <span className={SLOT} aria-hidden />
    </span>
  );
}
