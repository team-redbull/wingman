"use client";

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { readablePhase, runSubject, runTone, startedAgo, whoHint, whoLabel, type ListedRun, type RunTone } from "@/lib/inventory/runs";
import { cn } from "@/lib/utils";
import type { InventoryRun } from "@/types";
import { DIVIDER, HEAD_BG, HEADER_CELL } from "./table-style";

const TONE: Record<RunTone, string> = {
  running: "bg-primary/12 text-primary",
  completed: "bg-status-ready/15 text-status-ready-fg",
  failed: "bg-status-error/12 text-status-error",
  other: "bg-muted text-muted-foreground",
};

function Started({ run, now }: { run: InventoryRun; now: number }) {
  if (!run.started_at) return <span className="text-muted-foreground">—</span>;
  const at = Date.parse(run.started_at);
  return (
    <span className="whitespace-nowrap text-xs tabular-nums" title={run.started_at}>
      {startedAgo(at, Math.max(now, at))}
    </span>
  );
}

function Who({ run }: { run: ListedRun }) {
  const who = whoLabel(run);
  return (
    <Hint hint={whoHint(run)} label={`${who}: why`}>
      <span
        data-testid="run-origin"
        className={cn(
          "whitespace-nowrap rounded-full px-2 py-px text-xs",
          run.origin === "named" || run.requested_by ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
        )}
      >
        {who}
      </span>
    </Hint>
  );
}

/** The InfraEnv pool a server went into, or that it is a node of the MCE itself, in no pool; its MCE under either. */
function Pool({ run }: { run: ListedRun }) {
  return (
    <>
      <span className={cn("block whitespace-nowrap text-xs", !run.node && "font-mono")} data-testid={run.node ? "run-own-node" : undefined}>
        {run.node ? "Own node" : (run.infra_env ?? "—")}
      </span>
      <span className="block whitespace-nowrap font-mono text-[11px] text-muted-foreground">{run.mce ?? run.workflow_id}</span>
    </>
  );
}

/** A run that installed its server below HEALTHY on request (`max_health`, or the retired `allow_unhealthy`), what in its tooltip. */
function Waived({ run }: { run: InventoryRun }) {
  if (run.health_checks_waived.length === 0) return null;
  return (
    <Hint hint={`Installed below HEALTHY on request: ${run.health_checks_waived.join("; ")}.`} label="Installed below HEALTHY: what">
      <span data-testid="run-waived" className="whitespace-nowrap rounded-full bg-status-warning/15 px-2 py-px text-xs text-status-warning-fg">
        below HEALTHY
      </span>
    </Hint>
  );
}

function Status({ run }: { run: InventoryRun }) {
  const phase = readablePhase(run.phase, run.status);
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span className={cn("rounded-full px-2 py-px text-xs font-medium", TONE[runTone(run.status)])}>{run.status}</span>
      {phase && <span className="whitespace-nowrap text-xs text-muted-foreground">{phase}</span>}
      <Waived run={run} />
    </span>
  );
}

const HEADERS = ["Started", "Who", "Pool", "Server", "Status", "Error"] as const;

/**
 * A row, or a part of the runs, on the columns of every part: a subgrid of the
 * runs' grid (`RunsGrid`), so a cell of Now and one of History share a width.
 */
const ON_COLUMNS = "col-span-full grid grid-cols-subgrid";
const CELL = "px-3 py-1.5";

function RunRow({ run, now }: { run: ListedRun; now: number }) {
  return (
    <div
      role="row"
      data-testid="run-row"
      data-workflow={run.workflow_id}
      className={cn(ON_COLUMNS, "items-center transition-colors hover:bg-muted/40")}
    >
      <div role="cell" className={CELL}>
        <Started run={run} now={now} />
      </div>
      <div role="cell" className={CELL}>
        <Who run={run} />
      </div>
      <div role="cell" className={CELL}>
        <Pool run={run} />
      </div>
      <div role="cell" className={CELL}>
        <span className="whitespace-nowrap font-mono text-xs">{runSubject(run)}</span>
      </div>
      <div role="cell" className={CELL}>
        <Status run={run} />
      </div>
      <div role="cell" className={cn(CELL, "min-w-0")}>
        {run.error && (
          <span className="block truncate text-xs text-status-error" title={run.error}>
            {run.error}
          </span>
        )}
      </div>
    </div>
  );
}

/** A part's runs, in the order given, timed by `now`: the section's clock, the one that split them. */
export function RunRows({ runs, now }: { runs: ListedRun[]; now: number }) {
  return runs.map((run) => <RunRow key={`${run.workflow_id}@${run.started_at ?? ""}`} run={run} now={now} />);
}

/** One line across a part's table, under its rows: its Show more. */
export function RunsLine({ children }: { children: ReactNode }) {
  return (
    <div role="row" className={ON_COLUMNS}>
      <div role="cell" className="col-span-full px-3 py-1.5 text-xs text-muted-foreground">
        {children}
      </div>
    </div>
  );
}

/**
 * A part of the runs, `Now ⓘ · 6` or `History ⓘ · 10 of 37`: a heading of its
 * own over a table of its own, with its own column names. With `empty`, the
 * part has no run and says so in one quiet line instead of a table.
 */
export function RunsPart({
  title,
  label,
  hint,
  count,
  empty,
  testId,
  children,
}: {
  title: string;
  /** The table's name for a screen reader: "Runs now". */
  label: string;
  hint: string;
  count?: ReactNode;
  empty?: ReactNode;
  testId: string;
  children?: ReactNode;
}) {
  return (
    <div data-testid={testId} className={cn(ON_COLUMNS, "gap-y-1.5")}>
      <h3 className="col-span-full flex items-center gap-1 text-xs font-semibold text-foreground/75">
        {title}
        <Hint hint={hint} label={`About ${title}`}>
          <Info aria-hidden className="h-3 w-3 text-muted-foreground" />
        </Hint>
        {count}
      </h3>
      {empty ? (
        <p className="col-span-full rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div role="table" aria-label={label} className={cn(ON_COLUMNS, "overflow-hidden rounded-xl border bg-card text-sm")}>
          <div role="rowgroup" className={cn(ON_COLUMNS, HEAD_BG, "border-b", DIVIDER.header)}>
            <div role="row" className={ON_COLUMNS}>
              {HEADERS.map((header) => (
                <div key={header} role="columnheader" className={HEADER_CELL}>
                  {header}
                </div>
              ))}
            </div>
          </div>
          <div role="rowgroup" className={cn(ON_COLUMNS, "divide-y", DIVIDER.rows)}>
            {children}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The add-server runs' parts (Now, then History), each a table of its own
 * under its own heading, laid on one grid so their columns still line up: a
 * column is as wide as its widest cell in either part, and the error takes
 * the rest. A narrow screen scrolls the parts sideways together.
 */
export function RunsGrid({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto pt-0.5">
      <div className="grid min-w-[46rem] grid-cols-[repeat(5,auto)_minmax(10rem,1fr)] gap-y-6">{children}</div>
    </div>
  );
}
