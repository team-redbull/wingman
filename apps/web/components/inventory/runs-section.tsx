"use client";

import { useState, type ReactNode } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/common/hint";
import { ProblemList } from "@/components/common/problem-list";
import { useNow } from "@/hooks/use-now";
import { useInventoryRuns } from "@/lib/api/inventory";
import { HISTORY_STEP, listedRuns, moreRuns, runningCount, splitRuns, type ListedRun } from "@/lib/inventory/runs";
import { useMceRuns } from "@/lib/mce-runs";
import type { Availability } from "@/types";
import { RunRows, RunsGrid, RunsLine, RunsPart } from "./runs-table";

function SectionTitle({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <h2 className="text-sm font-semibold">{title}</h2>
      <Hint hint={hint} label={`About ${title}`}>
        <Info aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      </Hint>
      {children}
    </div>
  );
}

/** The runs still going and those started in the last hour, every one of them. */
function NowPart({ runs, now }: { runs: ListedRun[]; now: number }) {
  const count = runs.length > 0 && (
    <span className="font-normal tabular-nums text-muted-foreground">
      <span aria-hidden>· </span>
      <span data-testid="runs-now-count">{runs.length}</span>
    </span>
  );
  return (
    <RunsPart
      testId="runs-now"
      title="Now"
      label="Runs now"
      hint="Running, or started in the last hour. A run that has ended moves to History an hour after it started."
      count={count}
      empty={runs.length === 0 && <span data-testid="runs-now-empty">Nothing running and no run in the last hour</span>}
    >
      <RunRows runs={runs} now={now} />
    </RunsPart>
  );
}

/** Every older run, the newest ten at first, ten more at a time. */
function HistoryPart({ runs, now }: { runs: ListedRun[]; now: number }) {
  const [shown, setShown] = useState(HISTORY_STEP);
  if (runs.length === 0) return null;
  const visible = runs.slice(0, shown);
  const more = moreRuns(runs.length, shown);
  const count = (
    <span className="font-normal tabular-nums text-muted-foreground">
      <span aria-hidden>· </span>
      <span data-testid="runs-history-count">{visible.length < runs.length ? `${visible.length} of ${runs.length}` : runs.length}</span>
    </span>
  );
  return (
    <RunsPart
      testId="runs-history"
      title="History"
      label="Older runs"
      hint="Older runs, newest first. Wingman reads the orchestrator's newest 50 runs; older ones are not shown."
      count={count}
    >
      <RunRows runs={visible} now={now} />
      {more > 0 && (
        <RunsLine>
          <Button variant="outline" size="xs" onClick={() => setShown((n) => n + more)} data-testid="runs-history-more">
            Show {more} more
          </Button>
        </RunsLine>
      )}
    </RunsPart>
  );
}

/** The runs split at a clock that ticks every 5 s, so a run leaves Now on its own an hour after it started. */
function RunParts({ runs }: { runs: ListedRun[] }) {
  const now = useNow(5_000);
  if (runs.length === 0) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="runs-none">
        No add-server runs: neither herzi nor a person has added servers lately.
      </p>
    );
  }
  const parts = splitRuns(runs, now);
  return (
    <RunsGrid>
      <NowPart runs={parts.now} now={now} />
      <HistoryPart runs={parts.history} now={now} />
    </RunsGrid>
  );
}

/** One workflow's runs that could not be read, and why. */
interface Unread {
  what: string;
  error: Error;
}

/**
 * The page's two reads as one list: add-server-to-mce's runs (herzi's
 * included; none without the orchestrator) and those that add a node to an
 * MCE itself (ADR-0082). One that cannot be read leaves the other's shown.
 */
function useRunLists(orchestrator: boolean): { runs: ListedRun[]; isLoading: boolean; unread: Unread[] } {
  const agents = useInventoryRuns({ enabled: orchestrator });
  const nodes = useMceRuns();
  const unread: Unread[] = [];
  if (agents.error && !agents.data) unread.push({ what: "The runs that install servers into pools", error: agents.error });
  if (nodes.error && !nodes.data) unread.push({ what: "The runs that add an MCE's own nodes", error: nodes.error });
  return {
    runs: listedRuns(agents.data?.runs ?? [], nodes.data?.runs ?? []),
    isLoading: agents.isLoading || nodes.isLoading,
    unread,
  };
}

/** Which runs are missing from the list, in a quiet line above the others'. */
function Missing({ unread }: { unread: Unread }) {
  return (
    <p role="status" className="flex items-start gap-1.5 text-xs text-status-warning-fg" data-testid="runs-missing">
      <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0">{unread.what} are not shown: they could not be read. {unread.error.message}</span>
    </p>
  );
}

/** The runs that were read, and what could not be. */
function RunsBody({ lists, availability }: { lists: ReturnType<typeof useRunLists>; availability: Availability }) {
  const { runs, isLoading, unread } = lists;
  if (isLoading) return <Skeleton className="h-24 w-full" />;
  if (unread.length > 1) {
    return unread.map(({ what, error }) => <ProblemList key={what} error={error} title={`${what} could not be read`} />);
  }
  return (
    <>
      {unread.map((one) => <Missing key={one.what} unread={one} />)}
      {!availability.available && <p className="text-xs text-muted-foreground" data-testid="runs-off">{availability.detail}</p>}
      {(runs.length > 0 || (availability.available && unread.length === 0)) && <RunParts runs={runs} />}
    </>
  );
}

/**
 * Every MCE's add-server runs, whatever is picked above (ADR-0057), and the
 * runs that add a node to an MCE itself (ADR-0082): Now (the runs going and
 * those of the last hour, all shown) and History (the older ones, trimmed),
 * each a table under its own heading (the 2026-12-24 amendment).
 */
export function RunsSection({ availability }: { availability: Availability }) {
  const lists = useRunLists(availability.available);
  const running = runningCount(lists.runs);
  return (
    <section className="space-y-2" aria-label="Add-server runs">
      <SectionTitle
        title="Runs"
        hint="The platform's runs on every MCE, whichever MCE and InfraEnvs are picked above: add-server-to-mce into every InfraEnv, herzi's and people's, and add-server-to-upi, which adds an MCE's own node. A named install is a person's; a pool draw is herzi's or a person's, which the orchestrator does not record."
      >
        <span className="text-xs text-muted-foreground">
          <span aria-hidden>· </span>
          <span data-testid="runs-scope">every MCE and InfraEnv</span>
          {running > 0 && (
            <>
              <span aria-hidden> · </span>
              <span data-testid="runs-running">{running} running</span>
            </>
          )}
        </span>
      </SectionTitle>
      <RunsBody lists={lists} availability={availability} />
    </section>
  );
}
