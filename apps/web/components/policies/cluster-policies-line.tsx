"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Repeat2, Scale } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { PRESS } from "@/components/clusters/edit-nodepools/styles";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { cn } from "@/lib/utils";
import type { ClusterPolicies, ClusterLimit, PendingSwap } from "@/types";
import { ApplyDialog } from "./apply-dialog";

/** Its nodes against the tightest limit it is over: `46 / 40 nodes`, the rule in the hint. */
function OverLimit({ nodes, over }: { nodes: number; over: ClusterLimit[] }) {
  const tightest = over.reduce((a, b) => (b.max < a.max ? b : a));
  return (
    <Hint
      hint={`Over ${over.map((l) => `${l.policy} (${l.max})`).join(", ")}: kept, and it cannot grow. Shrinking and other edits are fine.`}
      label="Over a limit policy"
      className="inline-flex items-center gap-1.5 rounded-full bg-status-warning/12 px-2 py-0.5 font-medium text-status-warning-fg"
      testId="cluster-policies-over"
    >
      <Scale className="size-3" aria-hidden />
      <span className="tabular-nums">{nodes} / {tightest.max}</span> nodes
    </Hint>
  );
}

/** One pending replacement: `a → b pending · Apply`; overdue after its deadline; a flavor cluster names its flavor instead. */
function Pending({ swap, flavor, onApply }: { swap: PendingSwap; flavor: string | null; onApply: () => void }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" data-testid={`cluster-pending-${swap.policy}`}>
      <Repeat2 className="size-3 shrink-0" aria-hidden />
      <Hint
        hint={`Policy ${swap.policy}: ${swap.nodepools.map((n) => n.name).join(", ")}${swap.deadline ? `, by ${swap.deadline}` : ""}.`}
        label={`${swap.policy}: what it changes`}
        className="min-w-0 truncate font-mono text-[11px]"
      >
        {swap.source} → {swap.target}
      </Hint>
      <span className={cn(swap.overdue && "font-medium text-status-warning-fg")} data-testid={`cluster-pending-${swap.policy}-state`}>
        {swap.overdue ? "overdue" : "pending"}
      </span>
      <span aria-hidden>·</span>
      {flavor ? (
        <Link href={`/specs/${encodeURIComponent(flavor)}`} className="text-primary hover:underline" data-testid={`cluster-pending-${swap.policy}-flavor`}>
          through {flavor}
        </Link>
      ) : (
        <button
          type="button"
          onClick={onApply}
          className={cn("rounded px-1 font-medium text-primary hover:bg-primary/10", PRESS)}
          data-testid={`cluster-pending-${swap.policy}-apply`}
        >
          Apply
        </button>
      )}
    </span>
  );
}

/**
 * What the platform's policies say about a cluster (ADR-0076), quiet lines
 * under its header, and nothing when there is nothing to say: its nodes
 * against a limit it is over (`46 / 40 nodes`: kept, it cannot grow), and
 * each replacement still pending on it with **Apply**, its own merge
 * request (a flavor cluster names its flavor, whose next version carries
 * it). An admin's read.
 */
export function ClusterPoliciesLine({ name, where, enabled, lastCommitId }: {
  name: string;
  where: string;
  enabled: boolean;
  /** The commit the cluster file was read at: Apply's guard. */
  lastCommitId: string | null;
}) {
  const [applying, setApplying] = useState<PendingSwap | null>(null);
  const { data } = useQuery<ClusterPolicies>({
    queryKey: day1Keys.clusters.policies(name),
    queryFn: () => day1Api.policies.cluster(name, where),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
  const over = (data?.limits ?? []).filter((limit) => limit.over);
  const pending = data?.pending ?? [];
  const nodes = data?.nodes ?? null;
  if (!data || ((nodes === null || over.length === 0) && pending.length === 0)) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground" data-testid="cluster-policies">
      {nodes !== null && over.length > 0 && <OverLimit nodes={nodes} over={over} />}
      {pending.map((swap) => (
        <Pending key={swap.policy} swap={swap} flavor={data.flavor ?? null} onApply={() => setApplying(swap)} />
      ))}
      {applying && <ApplyDialog name={name} where={where} swap={applying} lastCommitId={lastCommitId} onClose={() => setApplying(null)} />}
    </div>
  );
}
