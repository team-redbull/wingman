"use client";

import { useId } from "react";
import { ArrowUpRight, Lock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ReplicasStepper } from "@/components/clusters/scale/replicas-stepper";
import { poolLabel } from "@/lib/logical-names";
import { zoneLabel } from "@/lib/node-types";
import { cn } from "@/lib/utils";
import { cellChange, type CellChange } from "./changes";
import type { PoolView, ZoneRowView } from "./model";
import { ScaleSize } from "./scale-size";
import { PRESS, TIP } from "./styles";
import type { PoolActions } from "./use-nodepools-editor";

/** What the cell's tooltip says: its NodePool, whether its name is kept, who sizes it, what it was, and why it cannot be deleted. */
function CellHint({ row, change, deleteOff, byScale }: { row: ZoneRowView; change: CellChange; deleteOff: boolean; byScale: boolean }) {
  const name = <span className="font-mono">{row.name}</span>;
  return (
    <span className="flex flex-col gap-0.5">
      {change.kind === "none" ? <span>Raising adds {name}</span> : <span>NodePool {name}</span>}
      {change.kind === "kept" && (
        <span className="flex items-center gap-1 opacity-80">
          <Lock className="size-3 shrink-0" aria-hidden />
          Name kept: renaming would replace every node
        </span>
      )}
      {byScale && change.kind !== "deleted" && (
        <span className="flex items-center gap-1 opacity-80">
          <ArrowUpRight className="size-3 shrink-0" aria-hidden />
          Sized by Scale, on the Nodes tab
        </span>
      )}
      {change.kind === "added" && <span className="opacity-80">New: merging adds it</span>}
      {change.kind === "deleted" && <span className="opacity-80">Deleted: merging removes it</span>}
      {change.kind === "kept" && change.changed && change.was !== null && (
        <span className={byScale ? undefined : "opacity-80"}>was {change.was}{byScale && ": day1 refuses this, only Scale sizes it"}</span>
      )}
      {deleteOff && <span className="opacity-80">Deleting needs live status</span>}
    </span>
  );
}

/** A zone's block: one width, so a card's zones line up in columns; its state on the block itself. */
const BLOCK = cn(
  "group/pool flex w-full items-center gap-2 rounded-md border border-border/70 bg-muted/30 py-1 pr-1 pl-2.5 sm:w-[13.5rem]",
  "transition-[border-color,background-color] duration-150 hover:bg-muted/50",
  "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50"
);

/**
 * One zone of a node type (ADR-0072, ADR-0075), a small block of its own (the
 * user, 2026-12-18: "so people can see the divide between them"): its zone,
 * its NodePool's replicas, and the trash for an empty NodePool at its right
 * edge. An existing NodePool's replicas are read-only, with the way to Scale
 * on the Nodes tab, which sizes it (ADR-0062 decision 5); a NodePool the
 * edit adds has a stepper. A zone with no NodePool shows 0 in a dashed
 * block: raising it adds one; a changed one has an accent border and number,
 * a warning one when the text changed an existing NodePool's replicas. Its
 * NodePool, whether the name is kept, who sizes it and what changed are in
 * its tooltip (hover anywhere on the block, or focus) and in its description.
 */
export function ZoneCell({ pool, row, actions, testId, trashSlot }: {
  pool: PoolView;
  row: ZoneRowView;
  actions: PoolActions;
  testId: string;
  /** Another block of the card has a trash: this one keeps its place, so the steppers line up. */
  trashSlot: boolean;
}) {
  const hintId = useId();
  const change = cellChange(row, actions.base);
  const none = row.index === null;
  const empty = !none && actions.isEmpty(row);
  const deleteOff = !none && row.replicas === 0 && actions.statusOff;
  const byScale = actions.byScale(row);
  // The text changed an existing NodePool's replicas (in YAML): day1 refuses it
  const refused = byScale && change.kind === "kept" && change.changed;
  const hint = <CellHint row={row} change={change} deleteOff={deleteOff} byScale={byScale} />;
  return (
    <li
      className="w-full sm:w-auto"
      data-testid={testId}
      data-none={none ? "" : undefined}
      data-changed={change.changed ? "" : undefined}
      data-by-scale={byScale ? "" : undefined}
    >
      <Tooltip>
        <TooltipTrigger
          closeOnClick={false}
          render={<div />}
          className={cn(
            BLOCK,
            none && "border-dashed border-muted-foreground/40 bg-transparent",
            change.changed && (refused ? "border-status-warning/40 bg-status-warning/5" : "border-primary/60 bg-primary/5")
          )}
          data-testid={`${testId}-block`}
        >
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{zoneLabel(row.zone, row.infraEnv)}</span>
          {byScale ? (
            <ScaleSize
              name={row.name}
              replicas={row.replicas}
              refused={refused}
              href={none ? null : actions.nodesHref}
              describedBy={hintId}
              testId={`${testId}-size`}
            />
          ) : row.replicas === null ? (
            <span className="px-2 text-xs text-muted-foreground">in YAML</span>
          ) : (
            <span className={cn(none && !change.changed && "opacity-60")}>
              <ReplicasStepper
                name={`${row.name} (${poolLabel(pool.name)})`}
                value={row.replicas}
                onValue={(value) => Number.isInteger(value) && actions.setReplicas(pool, row, value)}
                disabled={false}
                changed={change.changed && change.kind !== "deleted"}
                describedBy={hintId}
                bare
              />
            </span>
          )}
          {empty && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className={cn("text-muted-foreground hover:text-destructive", PRESS)}
              onClick={() => actions.remove(row)}
              aria-label={`Delete NodePool ${row.name}`}
              data-testid={`${testId}-delete`}
            >
              <Trash2 />
            </Button>
          )}
          {!empty && trashSlot && <span className="size-6 shrink-0" aria-hidden />}
        </TooltipTrigger>
        <TooltipContent className={TIP}>{hint}</TooltipContent>
      </Tooltip>
      <span id={hintId} hidden>
        {hint}
      </span>
    </li>
  );
}
