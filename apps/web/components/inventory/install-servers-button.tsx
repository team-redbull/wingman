"use client";

import { useId } from "react";
import { HardDriveDownload } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import type { FreezeTarget } from "@/lib/freezes";
import type { Availability } from "@/types";

/**
 * The page's Install servers, for admins (a viewer gets nothing: day1 refuses
 * anyone else's start). Where installing is off here, it is shown disabled
 * with day1's one-line reason on hover and for screen readers, so the feature
 * is found and the reason is known. A change freeze over `target` (the MCE
 * shown, else the whole platform) holds it too (ADR-0079).
 */
export function InstallServersButton({ availability, onOpen, target }: { availability: Availability; onOpen: () => void; target: FreezeTarget }) {
  const reasonId = useId();
  const frozen = useFrozen(target);
  const off = !availability.available;
  const button = (
    <button
      type="button"
      onClick={onOpen}
      disabled={off || frozen !== null}
      aria-describedby={off ? reasonId : undefined}
      data-testid="install-servers"
      className={buttonVariants({ size: "sm" })}
    >
      <HardDriveDownload aria-hidden className="h-4 w-4" />
      Install servers
    </button>
  );
  if (!off) return <FrozenHint freeze={frozen} testId="install-servers-frozen">{button}</FrozenHint>;
  const reason = availability.detail ?? "Installing servers is off on this Wingman.";
  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" tabIndex={0} data-testid="install-servers-off" />}>
            {button}
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{reason}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <span id={reasonId} className="sr-only">{reason}</span>
    </>
  );
}
