"use client";

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { originHint, originLabel, readablePhase, runSubject, runTone, startedAgo, type RunTone } from "@/lib/inventory/runs";
import { cn } from "@/lib/utils";
import type { InventoryRun } from "@/types";
import { DIVIDER, HEADER_CELL, STICKY_HEAD } from "./table-style";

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

function Origin({ run }: { run: InventoryRun }) {
  return (
    <Hint hint={originHint(run.origin)} label={`${originLabel(run.origin)}: why`}>
      <span
        data-testid="run-origin"
        className={cn(
          "whitespace-nowrap rounded-full px-2 py-px text-xs",
          run.origin === "named" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
        )}
      >
        {originLabel(run.origin)}
      </span>
    </Hint>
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

function RunRow({ run, now }: { run: InventoryRun; now: number }) {
  return (
    <tr data-testid="run-row" data-workflow={run.workflow_id} className="transition-colors hover:bg-muted/40">
      <td className="px-3 py-1.5 align-middle">
        <Started run={run} now={now} />
      </td>
      <td className="px-3 py-1.5 align-middle">
        <Origin run={run} />
      </td>
      <td className="px-3 py-1.5 align-middle">
        <span className="block min-w-0">
          <span className="block whitespace-nowrap font-mono text-xs">{run.infra_env ?? "—"}</span>
          <span className="block whitespace-nowrap font-mono text-[11px] text-muted-foreground">{run.mce ?? run.workflow_id}</span>
        </span>
      </td>
      <td className="px-3 py-1.5 align-middle">
        <span className="whitespace-nowrap font-mono text-xs">{runSubject(run)}</span>
      </td>
      <td className="px-3 py-1.5 align-middle">
        <Status run={run} />
      </td>
      <td className="w-full min-w-40 max-w-0 px-3 py-1.5 align-middle">
        {run.error && (
          <span className="block truncate text-xs text-status-error" title={run.error}>
            {run.error}
          </span>
        )}
      </td>
    </tr>
  );
}

/** A part's runs, in the order given, timed by `now`: the section's clock, the one that split them. */
export function RunRows({ runs, now }: { runs: InventoryRun[]; now: number }) {
  return runs.map((run) => <RunRow key={`${run.workflow_id}@${run.started_at ?? ""}`} run={run} now={now} />);
}

/** One line across the table, under a part's rows: its quiet note, or its Show more. */
export function RunsLine({ children }: { children: ReactNode }) {
  return (
    <tr>
      <td colSpan={HEADERS.length} className="px-3 py-1.5 text-xs text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

/** A part of the runs, `Now ⓘ` or `History ⓘ · 10 of 37`: its heading row, then its rows. */
export function RunsPart({
  title,
  hint,
  count,
  testId,
  children,
}: {
  title: string;
  hint: string;
  count?: ReactNode;
  testId: string;
  children: ReactNode;
}) {
  return (
    <tbody data-testid={testId} className={cn("divide-y border-t", DIVIDER.rows, DIVIDER.header)}>
      <tr className="bg-muted/40">
        <th scope="rowgroup" colSpan={HEADERS.length} className="px-3 py-1 text-left text-xs font-semibold text-foreground/75">
          <span className="flex items-center gap-1">
            {title}
            <Hint hint={hint} label={`About ${title}`}>
              <Info aria-hidden className="h-3 w-3 text-muted-foreground" />
            </Hint>
            {count}
          </span>
        </th>
      </tr>
      {children}
    </tbody>
  );
}

/**
 * The add-server runs in parts (Now, History), one table so the parts' columns
 * line up: dense rows under a sticky header.
 */
export function RunsTable({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-auto rounded-xl border bg-card">
      <table aria-label="Add-server runs" className="w-full border-collapse text-sm">
        <thead className={STICKY_HEAD}>
          <tr className={cn("border-b", DIVIDER.header)}>
            {HEADERS.map((header) => (
              <th key={header} scope="col" className={HEADER_CELL}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        {children}
      </table>
    </div>
  );
}
