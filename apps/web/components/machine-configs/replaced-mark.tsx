"use client";

import { Hint } from "@/components/common/hint";
import type { Replacement } from "@/types";

/**
 * Under a config entry a replacement policy replaces (ADR-0076): one quiet
 * line, "replaced by worker-ntp-configuration", and where it goes from here
 * in the hint. Nothing for any other entry.
 */
export function ReplacedMark({ by, testId }: { by: Replacement | undefined; testId: string }) {
  if (!by) return null;
  const what = by.kind === "network-config" ? `the ${by.to} template` : by.to;
  return (
    <p className="pl-1 text-[11px] text-status-warning-fg" data-testid={testId}>
      <Hint
        hint={`Policy ${by.policy}${by.deadline ? `, by ${by.deadline}` : ""}. New nodepools get ${what}; a flavor's next version swaps it, and a cluster swaps it with its next change that rolls the NodePool.`}
        label={`Replaced by ${by.to}`}
        className="underline decoration-dotted underline-offset-2"
      >
        replaced by {by.to}
      </Hint>
    </p>
  );
}
