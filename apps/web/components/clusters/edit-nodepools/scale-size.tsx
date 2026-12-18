"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** One end of a stepper, its − or its + (`ReplicasStepper`'s size): the number sits where a stepper's does. */
const SLOT = "flex size-8 shrink-0 items-center justify-center pointer-coarse:size-10";

/** The way to Scale, in the + slot: quiet until its block is hovered or it is focused, as a stepper's − + are. */
const LINK = cn(
  SLOT,
  "group/step rounded-md text-muted-foreground outline-none transition-colors duration-150",
  "hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground",
  "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
);
const ICON = cn(
  "size-3.5 opacity-50 transition-[opacity,scale] duration-100 ease-out",
  "group-hover/pool:opacity-100 group-focus-visible/step:opacity-100 pointer-coarse:opacity-100",
  "group-active/step:scale-[0.82] motion-reduce:transition-none motion-reduce:group-active/step:scale-100"
);

/**
 * An existing NodePool's replicas in its zone's block, read-only: Scale on
 * the cluster's Nodes tab sizes it (ADR-0062 decision 5; ADR-0075's second
 * 2026-12-18 amendment). One stepper wide, its number in the stepper's
 * column, so a card's numbers line up whether a block steps or not; in the
 * + slot the link to the Nodes tab, in a new browser tab so the edit stays.
 * `refused`: the text changed it (in YAML), which day1 refuses.
 */
export function ScaleSize({ name, replicas, refused, href, describedBy, testId }: {
  name: string;
  /** `null` when the file's is not a whole number. */
  replicas: number | null;
  refused: boolean;
  /** The Nodes tab; `null` for a NodePool the edit deleted, which Scale no longer sizes here. */
  href: string | null;
  /** The zone's tooltip, as the link's description. */
  describedBy: string;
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
      {href ? (
        <Link
          href={href}
          target="_blank"
          className={LINK}
          aria-label={`Scale ${name} on the Nodes tab (new tab)`}
          aria-describedby={describedBy}
          data-testid={`${testId}-scale`}
        >
          <ArrowUpRight className={ICON} aria-hidden />
        </Link>
      ) : (
        <span className={SLOT} aria-hidden />
      )}
    </span>
  );
}
