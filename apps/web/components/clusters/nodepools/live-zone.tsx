"use client";

import { useId, type ReactNode } from "react";
import { ChevronRight, Clock, Loader2 } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ReplicasStepper, stepperInputId } from "@/components/clusters/scale/replicas-stepper";
import { day1Of, scalable } from "@/components/clusters/scale/scale-pool";
import { useScaleTab } from "@/components/clusters/scale/scale-tab";
import type { ZoneRowView } from "@/components/clusters/edit-nodepools/model";
import { TIP } from "@/components/clusters/edit-nodepools/styles";
import { zoneLabel } from "@/lib/node-types";
import { cn } from "@/lib/utils";
import type { Health } from "./model";

/** One end of a stepper (`ReplicasStepper`'s − or +): a fixed size sits in the stepper's columns. */
const SLOT = "flex size-8 shrink-0 items-center justify-center pointer-coarse:size-10";

const DOT: Record<Health["tone"], string> = {
  ready: "bg-status-ready",
  short: "bg-status-warning",
  problem: "bg-status-error",
  updating: "bg-status-provisioning animate-pulse motion-reduce:animate-none",
};

/** A zone's block: one width, so a card's zones line up in columns; its state on the block itself. */
const BLOCK = cn(
  "group/pool flex w-full items-center gap-1.5 rounded-md border border-border/70 bg-card py-1 pr-1 pl-1.5 shadow-xs sm:w-[15.5rem]",
  "transition-[border-color,background-color] duration-150 hover:bg-muted/40",
  "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50"
);

/** The size where a stepper's number is, when it cannot change now: why in the + slot (scaling now, or waiting). */
function FixedSize({ replicas, mark, testId }: { replicas: number | null; mark: ReactNode; testId: string }) {
  return (
    <span className="inline-flex shrink-0 items-stretch rounded-lg border border-transparent" data-testid={testId}>
      <span className={SLOT} aria-hidden />
      <span className="flex w-11 items-center justify-center border-x border-transparent text-sm font-semibold tabular-nums" data-testid={`${testId}-value`}>
        {replicas ?? "–"}
      </span>
      <span className="sr-only"> replicas</span>
      <span className={cn(SLOT, "text-muted-foreground")}>{mark}</span>
    </span>
  );
}

/** `2/2` beside a dot: the zone's ready and wanted nodes as live status reads them. */
export function HealthMark({ health }: { health: Health }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground tabular-nums" data-testid="zone-health" data-tone={health.tone}>
      <span className={cn("size-1.5 rounded-full", DOT[health.tone])} aria-hidden />
      {health.ready}/{health.desired}
      <span className="sr-only"> ready</span>
    </span>
  );
}

/** What the block's tooltip says: its NodePool, its health, and how its size changes now. */
function ZoneHint({ name, health, how }: { name: string; health: Health | null; how: string | null }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span>
        NodePool <span className="font-mono">{name}</span>
      </span>
      {health && <span className="opacity-80">{health.ready} of {health.desired} ready</span>}
      {health?.detail.map((line) => (
        <span key={line} className="opacity-80 break-words">{line}</span>
      ))}
      {how && <span className="opacity-80">{how}</span>}
    </span>
  );
}

/**
 * One zone of a logical nodepool as it is now (ADR-0078), a small block: its
 * zone, its health when live status is on (`2/2`), and its size. An admin's
 * − / + scales that one NodePool now through update-nodepool (ADR-0062): the
 * stepper sets the new size, and the card offers Scale up or Scale down,
 * which asks first; one run of the cluster at a time, so while one runs its
 * zone shows a spinner and every other zone waits (a clock). An admin opens
 * a zone to its nodes (the chevron). A viewer's is read-only.
 */
export function LiveZone({ row, health, running, expand, testId }: {
  row: ZoneRowView;
  health: Health | null;
  /** The cluster's run is scaling this NodePool now. */
  running: boolean;
  /** The chevron that opens the zone to its nodes: `null` for none (a viewer, or no nodes read), `"slot"` to keep its place. */
  expand: { open: boolean; toggle: () => void; controls: string } | "slot" | null;
  testId: string;
}) {
  const hintId = useId();
  const tab = useScaleTab();
  const day1 = tab ? day1Of(tab, row.name) : null;
  const steps = tab !== null && day1 !== null && scalable(tab, day1);
  const changed = tab?.state.change?.nodepool === row.name;
  // An admin's zones wait while a run goes; a viewer scales none, so nothing waits for them
  const waiting = !running && Boolean(tab?.isAdmin && tab.busy);
  const how = running ? "Scaling now" : waiting ? tab?.busy ?? null : steps ? "− / + scales it now: one commit to main, no merge request" : null;
  const hint = <ZoneHint name={row.name} health={health} how={how} />;
  const label = zoneLabel(row.zone, row.infraEnv);
  return (
    <li className="w-full sm:w-auto" data-testid={testId} data-state={running ? "running" : waiting ? "waiting" : changed ? "changed" : undefined}>
      <Tooltip>
        <TooltipTrigger
          closeOnClick={false}
          render={<div />}
          className={cn(
            BLOCK,
            changed && "border-primary/60 bg-primary/5",
            running && "border-status-provisioning/50 bg-status-provisioning/5"
          )}
          data-testid={`${testId}-block`}
        >
          {expand === "slot" && <span className="size-5 shrink-0" aria-hidden />}
          {expand && expand !== "slot" && (
            <button
              type="button"
              onClick={expand.toggle}
              aria-expanded={expand.open}
              aria-controls={expand.controls}
              aria-label={`Nodes of ${row.name}`}
              className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              data-testid={`${testId}-expand`}
            >
              <ChevronRight className={cn("size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none", expand.open && "rotate-90")} aria-hidden />
            </button>
          )}
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{label}</span>
          {health && <HealthMark health={health} />}
          {steps && tab ? (
            <ReplicasStepper
              name={row.name}
              value={tab.state.valueOf(row.name)}
              onValue={(n) => tab.state.edit(row.name, n)}
              disabled={false}
              changed={changed}
              describedBy={hintId}
              inputId={stepperInputId(row.name)}
              quiet
            />
          ) : (
            <FixedSize
              replicas={row.replicas}
              testId={`${testId}-size`}
              mark={
                running ? (
                  <Loader2 className="size-3.5 animate-spin text-status-provisioning-fg motion-reduce:animate-none" aria-label="Scaling now" />
                ) : waiting ? (
                  <Clock className="size-3.5 opacity-70" aria-label="Waits for the running scale" />
                ) : null
              }
            />
          )}
        </TooltipTrigger>
        <TooltipContent className={TIP}>{hint}</TooltipContent>
      </Tooltip>
      <span id={hintId} hidden>
        {hint}
      </span>
    </li>
  );
}
