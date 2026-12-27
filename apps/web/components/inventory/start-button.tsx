"use client";

import { useId, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import type { FreezeTarget } from "@/lib/freezes";
import type { Availability } from "@/types";

/**
 * A button that opens a workflow's start (Install servers, Add node), for
 * admins: a viewer gets nothing, since day1 refuses anyone else's start. Where
 * it is off here, it is shown disabled with day1's one-line reason on hover
 * and for screen readers, so the feature is found and the reason is known. A
 * change freeze over `target` holds it too (ADR-0079). `testId` names the
 * button, and with `-off` or `-frozen` what holds it.
 */
export function StartButton({ availability, onOpen, target, off: offReason, testId, variant, children }: {
  availability: Availability;
  onOpen: () => void;
  target: FreezeTarget;
  /** Said when day1 gives no reason of its own. */
  off: string;
  testId: string;
  variant?: "default" | "outline";
  children: ReactNode;
}) {
  const reasonId = useId();
  const frozen = useFrozen(target);
  const off = !availability.available;
  const button = (
    <button
      type="button"
      onClick={onOpen}
      disabled={off || frozen !== null}
      aria-describedby={off ? reasonId : undefined}
      data-testid={testId}
      className={buttonVariants({ size: "sm", variant })}
    >
      {children}
    </button>
  );
  if (!off) return <FrozenHint freeze={frozen} testId={`${testId}-frozen`}>{button}</FrozenHint>;
  const reason = availability.detail ?? offReason;
  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" tabIndex={0} data-testid={`${testId}-off`} />}>
            {button}
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{reason}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <span id={reasonId} className="sr-only">{reason}</span>
    </>
  );
}
