"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, Loader2, TriangleAlert } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { ProblemList } from "@/components/common/problem-list";
import { Skeleton } from "@/components/ui/skeleton";
import { useNow } from "@/hooks/use-now";
import { day1Keys } from "@/lib/api/day1";
import { runTone } from "@/lib/inventory/runs";
import { joiningRuns, nodesSummary } from "@/lib/mce-nodes";
import { useMceNodes, useMceRuns } from "@/lib/mce-runs";
import { runStep, runTime } from "@/lib/new-mce";
import { cn } from "@/lib/utils";
import type { Mce, MceRun, OwnNode, OwnNodes } from "@/types";
import { AddNode } from "./add-node";
import { Section } from "./parts";

const ROLE: Record<OwnNode["role"], string> = { worker: "Worker", infra: "Infra", "control-plane": "Control plane" };
const STATE: Record<NonNullable<OwnNode["state"]>, { label: string; dot: string }> = {
  ready: { label: "Ready", dot: "bg-status-ready" },
  "not-ready": { label: "Not ready", dot: "bg-status-error" },
  cordoned: { label: "Cordoned", dot: "bg-status-warning" },
};
/** The name on a line of its own on a phone, then its facts; one line of columns from `sm` up. */
const ROW = "flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-xs sm:grid sm:grid-cols-[minmax(0,1fr)_6rem_6rem_13rem]";
const NAME = "w-full min-w-0 font-mono text-[13px] font-medium [overflow-wrap:anywhere]";

/** How full a node is: its pods against the most it takes. */
function Pods({ pods, allocatable }: { pods: number; allocatable: number }) {
  const share = Math.min(1, pods / Math.max(1, allocatable));
  return (
    <span className="ml-auto inline-flex items-center gap-2.5">
      <span role="meter" aria-label="Pods" aria-valuemin={0} aria-valuemax={allocatable} aria-valuenow={pods} className="h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:w-20">
        <span className={cn("block h-full rounded-full", share >= 0.8 ? "bg-status-warning" : "bg-status-ready")} style={{ width: `${share * 100}%` }} />
      </span>
      <span className="font-mono text-[11px] whitespace-nowrap tabular-nums text-muted-foreground sm:w-24 sm:text-right">{pods} / {allocatable} pods</span>
    </span>
  );
}

function NodeRow({ node }: { node: OwnNode }) {
  const state = node.state && STATE[node.state];
  return (
    <li className={ROW} data-testid="mce-node" data-node={node.name}>
      <span className={NAME}>{node.name}</span>
      <span className="text-muted-foreground">{ROLE[node.role]}</span>
      {state && (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", state.dot)} />
          {state.label}
        </span>
      )}
      {node.pods !== null && node.allocatable_pods !== null && <Pods pods={node.pods} allocatable={node.allocatable_pods} />}
    </li>
  );
}

const JOINING = {
  running: { icon: Loader2, tint: "bg-status-provisioning/5", tone: "animate-spin text-status-provisioning-fg motion-reduce:animate-none" },
  completed: { icon: CircleCheck, tint: "bg-status-ready/5", tone: "text-status-ready-fg" },
  other: { icon: CircleX, tint: "bg-status-error/5", tone: "text-status-error-fg" },
} as const;

/**
 * A server on its way in, or whose run ended in the last day: its step, who asked, how long, and a failed one's error.
 * Until the workflow has picked a server, what it picks from stands in for the name.
 */
function JoiningRow({ run, now }: { run: MceRun; now: number }) {
  const tone = runTone(run.status);
  const { icon: Icon, tint, tone: color } = JOINING[tone === "failed" ? "other" : tone];
  const facts = [run.requested_by && `asked by ${run.requested_by}`, runTime(run, now)].filter(Boolean).join(" · ");
  return (
    <li className={cn("px-4 py-2.5 text-xs", tint)} data-testid="mce-node-joining" data-server={run.server_name} data-status={run.status}>
      <span className={cn(NAME, "block")}>
        {run.server_name ?? run.pool ?? "—"}
        {run.server_name === null && <span className="ml-2 font-sans text-xs font-normal text-muted-foreground">no server yet</span>}
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-x-1.5">
        <Icon aria-hidden className={cn("h-3.5 w-3.5", color)} />
        <span className="font-medium">{runStep(run)}</span>
        <span className="tabular-nums text-muted-foreground">{facts}</span>
      </span>
      {run.error && <p className="mt-1 text-status-error-fg [overflow-wrap:anywhere]">{run.error}</p>}
    </li>
  );
}

/** How many nodes; what is missing from them (server-scan knows no state and no VM; pods can fail alone) waits in a hint. */
function Count({ read }: { read: OwnNodes }) {
  if (read.source === null) return null;
  const summary = nodesSummary(read);
  if (read.detail === null) return summary;
  const scan = read.source === "server-scan";
  return (
    <Hint
      hint={scan ? `Its physical workers, as server-scan last found them, with no state. ${read.detail}` : read.detail}
      className="underline decoration-dotted decoration-muted-foreground/50 underline-offset-4" testId="mce-nodes-about"
    >
      {scan ? `${summary} from server-scan` : `${summary}, pods not read`}
    </Hint>
  );
}

/** What stands in for the nodes when there is none to list: unknown is never said as none. */
function noNodes(read: OwnNodes): string {
  if (read.source === null) return `Unknown. ${read.detail ?? ""}`.trim();
  return read.source === "hub" ? "It lists no node." : "server-scan has no server installed in it.";
}

/**
 * The MCE's or the seed's own nodes, those joining above them, and Add node
 * (ADR-0082). A run that ends well has made a node, so they are read again.
 */
export function MceNodes({ mce }: { mce: Mce }) {
  const read = useMceNodes(mce.name);
  const runs = useMceRuns();
  const client = useQueryClient();
  const now = useNow();
  const nodes = read.data?.nodes ?? [];
  const joining = joiningRuns(runs.data?.runs ?? [], mce.name, nodes, now);
  const done = (runs.data?.runs ?? [])
    .filter((run) => run.kind === "add_node" && run.mce === mce.name && runTone(run.status) === "completed")
    .map((run) => `${run.workflow_id}@${run.closed_at}`).join(" ");
  useEffect(() => {
    if (done) void client.invalidateQueries({ queryKey: day1Keys.mces.nodes(mce.name) });
  }, [done, client, mce.name]);

  return (
    <Section title="Nodes" testId="mce-nodes" count={read.data && <Count read={read.data} />} action={<AddNode mce={mce} />}>
      {runs.error && !runs.data && (
        <p role="status" className="flex items-start gap-1.5 border-b px-4 py-2.5 text-xs text-status-warning-fg" data-testid="mce-nodes-runs-unread">
          <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0">The servers being added could not be read: {runs.error.message}</span>
        </p>
      )}
      {(joining.length > 0 || nodes.length > 0) && (
        <ul className="divide-y">
          {joining.map((run) => <JoiningRow key={`${run.workflow_id}@${run.started_at ?? ""}`} run={run} now={now} />)}
          {nodes.map((node) => <NodeRow key={node.name} node={node} />)}
        </ul>
      )}
      {read.isLoading ? (
        <div className="space-y-2 p-4"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-full" /></div>
      ) : read.error && !read.data ? (
        <div className="p-4"><ProblemList error={read.error} title="The nodes could not be read" /></div>
      ) : read.data && nodes.length === 0 && (
        <p className="border-t px-4 py-3 text-xs text-muted-foreground first:border-t-0" data-testid="mce-nodes-none">{noNodes(read.data)}</p>
      )}
    </Section>
  );
}
