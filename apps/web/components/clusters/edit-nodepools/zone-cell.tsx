"use client";

import { useId } from "react";
import { Lock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ReplicasStepper } from "@/components/clusters/scale/replicas-stepper";
import { poolLabel } from "@/lib/logical-names";
import { zoneLabel } from "@/lib/node-types";
import { cn } from "@/lib/utils";
import { cellChange, type CellChange } from "./changes";
import type { PoolView, ZoneRowView } from "./model";
import { PRESS, TIP } from "./styles";
import type { PoolActions } from "./use-nodepools-editor";

/** What the cell's tooltip says: its NodePool, whether its name is kept, what it was, and why it cannot be deleted. */
function CellHint({ row, change, deleteOff }: { row: ZoneRowView; change: CellChange; deleteOff: boolean }) {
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
      {change.kind === "added" && <span className="opacity-80">New: merging adds it</span>}
      {change.kind === "deleted" && <span className="opacity-80">Deleted: merging removes it</span>}
      {change.kind === "kept" && change.changed && change.was !== null && <span className="opacity-80">was {change.was}</span>}
      {deleteOff && <span className="opacity-80">Deleting needs live status</span>}
    </span>
  );
}

/**
 * One zone of a node type (ADR-0072, ADR-0075): its zone, its NodePool's
 * replicas, and the trash for an empty NodePool. A zone with no NodePool shows
 * 0, dimmed in a dashed frame: raising it adds one. Its NodePool, whether the
 * name is kept and what changed are in its tooltip (hover or focus) and in
 * the stepper's description.
 */
export function ZoneCell({ pool, row, actions, testId }: { pool: PoolView; row: ZoneRowView; actions: PoolActions; testId: string }) {
  const hintId = useId();
  const change = cellChange(row, actions.base);
  const none = row.index === null;
  const empty = !none && actions.isEmpty(row);
  const deleteOff = !none && row.replicas === 0 && actions.statusOff;
  const hint = <CellHint row={row} change={change} deleteOff={deleteOff} />;
  return (
    <li className="group/pool sm:w-48" data-testid={testId} data-none={none ? "" : undefined} data-changed={change.changed ? "" : undefined}>
      <Tooltip>
        <TooltipTrigger closeOnClick={false} render={<div className="flex w-fit items-center gap-1.5" />}>
          <span className="min-w-7 font-mono text-[11px] whitespace-nowrap text-muted-foreground sm:w-12">{zoneLabel(row.zone, row.infraEnv)}</span>
          {row.replicas === null ? (
            <span className="text-xs text-muted-foreground">in YAML</span>
          ) : (
            <span className={cn("rounded-lg", none && "opacity-60 outline-1 outline-offset-1 outline-dashed outline-muted-foreground/50")}>
              <ReplicasStepper
                name={`${row.name} (${poolLabel(pool.name)})`}
                value={row.replicas}
                onValue={(value) => Number.isInteger(value) && actions.setReplicas(pool, row, value)}
                disabled={false}
                changed={change.changed && change.kind !== "deleted"}
                describedBy={hintId}
                quiet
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
        </TooltipTrigger>
        <TooltipContent className={TIP}>{hint}</TooltipContent>
      </Tooltip>
      <span id={hintId} hidden>
        {hint}
      </span>
    </li>
  );
}
