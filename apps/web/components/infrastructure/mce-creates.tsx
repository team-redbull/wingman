"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, ExternalLink, GitPullRequest, Loader2, TriangleAlert } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { useNow } from "@/hooks/use-now";
import { day1Keys } from "@/lib/api/day1";
import { runTone } from "@/lib/inventory/runs";
import { useMceRuns } from "@/lib/mce-runs";
import { createStep, createTime, shownCreates } from "@/lib/new-mce";
import type { MceRun } from "@/types";

function StateIcon({ run }: { run: MceRun }) {
  const tone = runTone(run.status);
  if (tone === "running") return <Loader2 aria-hidden className="h-4 w-4 animate-spin text-status-provisioning-fg motion-reduce:animate-none" />;
  if (tone === "completed") return <CircleCheck aria-hidden className="h-4 w-4 text-status-ready-fg" />;
  return <CircleX aria-hidden className="h-4 w-4 text-status-error-fg" />;
}

/** One create: its name, its step, who asked and how long, its merge request while it waits, and a failed one's error. */
function CreateRow({ run, now }: { run: MceRun; now: number }) {
  const time = createTime(run, now);
  const facts = [run.requested_by && `asked by ${run.requested_by}`, time].filter(Boolean);
  const waits = run.merge_request_url !== null && runTone(run.status) !== "completed";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3" data-testid="mce-create" data-mce={run.mce ?? ""} data-status={run.status}>
      <StateIcon run={run} />
      <div className="min-w-0 flex-1 basis-64">
        <p className="font-mono text-[13px] font-medium break-all">{run.mce ?? run.workflow_id}</p>
        <p className="mt-0.5 text-xs text-muted-foreground" title={run.started_at ?? undefined}>
          <span className="font-medium text-foreground" data-testid="mce-create-step">{createStep(run)}</span>
          {facts.length > 0 && <span className="tabular-nums" data-testid="mce-create-facts"> · {facts.join(" · ")}</span>}
        </p>
        {run.error && <p className="mt-1 text-xs text-status-error-fg [overflow-wrap:anywhere]" data-testid="mce-create-error">{run.error}</p>}
      </div>
      {waits && (
        <a
          href={run.merge_request_url ?? undefined} target="_blank" rel="noopener noreferrer"
          className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="mce-create-merge-request"
        >
          <GitPullRequest aria-hidden />
          Review the merge request
          <ExternalLink aria-hidden className="opacity-60" />
        </a>
      )}
    </li>
  );
}

/**
 * The Customer MCEs being created, and those whose create ended in the last
 * day (ADR-0082), above the list: nothing when there are none. A create that
 * ends well has merged its day1 folder, so the list is read again.
 */
export function MceCreates({ enabled }: { enabled: boolean }) {
  const runs = useMceRuns({ enabled });
  const now = useNow();
  const client = useQueryClient();
  const creates = shownCreates(runs.data?.runs ?? [], now);
  const done = creates.filter((run) => runTone(run.status) === "completed").map((run) => run.workflow_id).join(" ");
  useEffect(() => {
    if (done) void client.invalidateQueries({ queryKey: day1Keys.fleet.allMces });
  }, [done, client]);

  if (!enabled) return null;
  if (runs.error && !runs.data) {
    return (
      <p role="status" className="flex items-start gap-1.5 text-xs text-status-warning-fg" data-testid="mce-creates-unread">
        <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0">The MCEs being created could not be read: {runs.error.message}</span>
      </p>
    );
  }
  if (creates.length === 0) return null;
  return (
    <section aria-label="MCEs being created" data-testid="mce-creates">
      <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
        {creates.map((run) => <CreateRow key={`${run.workflow_id}@${run.started_at ?? ""}`} run={run} now={now} />)}
      </ul>
    </section>
  );
}
