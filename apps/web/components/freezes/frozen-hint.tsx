"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Lock, Snowflake } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { frozenHint, type WriteBlock } from "@/lib/freezes";

/**
 * A write's button while a change freeze covers it (ADR-0079): the caller
 * disables it, and this puts the freeze in its hint, on hover, on focus and
 * for a screen reader (a disabled button takes no pointer, so the hint
 * hangs on a span around it). Without a freeze, the button as it is. While
 * another network is shown, its read-only line, with a lock (ADR-0081).
 */
export function FrozenHint({ freeze, children, testId = "frozen-hint" }: {
  freeze: WriteBlock | null;
  children: ReactNode;
  testId?: string;
}) {
  if (!freeze) return <>{children}</>;
  const hint = frozenHint(freeze);
  const Icon = freeze.read_only_network ? Lock : Snowflake;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={<span className="inline-flex cursor-not-allowed" tabIndex={0} aria-label={hint} data-testid={testId} />}
        >
          {children}
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          <Icon aria-hidden className="size-3.5 shrink-0" />
          {hint}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * A link to a write's form (New Cluster) that a freeze holds: shown disabled
 * with the freeze in its hint, else the link.
 */
export function FrozenLink({ freeze, href, className, children, testId }: {
  freeze: WriteBlock | null;
  href: string;
  className: string;
  children: ReactNode;
  testId?: string;
}) {
  if (!freeze) {
    return <Link href={href} className={className} data-testid={testId}>{children}</Link>;
  }
  return (
    <FrozenHint freeze={freeze} testId={testId ? `${testId}-frozen` : undefined}>
      <span aria-disabled="true" className={`${className} pointer-events-none opacity-50`}>{children}</span>
    </FrozenHint>
  );
}
