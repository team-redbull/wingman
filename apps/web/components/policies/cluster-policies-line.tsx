"use client";

import { useQuery } from "@tanstack/react-query";
import { Scale } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { day1Api, day1Keys } from "@/lib/api/day1";
import type { ClusterPolicies } from "@/types";

/**
 * What the platform's policies say about a cluster (ADR-0076), one quiet
 * line under its header, and nothing when there is nothing to say: its nodes
 * against a limit it is over (`46 / 40`). It is kept, and may shrink or take
 * any change that does not grow it; the hint says so. An admin's read.
 */
export function ClusterPoliciesLine({ name, where, enabled }: { name: string; where: string; enabled: boolean }) {
  const { data } = useQuery<ClusterPolicies>({
    queryKey: day1Keys.clusters.policies(name),
    queryFn: () => day1Api.policies.cluster(name, where),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
  const over = (data?.limits ?? []).filter((limit) => limit.over);
  if (!data || data.nodes === null || over.length === 0) return null;
  const tightest = over.reduce((a, b) => (b.max < a.max ? b : a));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" data-testid="cluster-policies">
      <Hint
        hint={`Over ${over.map((l) => `${l.policy} (${l.max})`).join(", ")}: kept, and it cannot grow. Shrinking and other edits are fine.`}
        label="Over a limit policy"
        className="inline-flex items-center gap-1.5 rounded-full bg-status-warning/12 px-2 py-0.5 font-medium text-status-warning-fg"
        testId="cluster-policies-over"
      >
        <Scale className="size-3" aria-hidden />
        <span className="tabular-nums">{data.nodes} / {tightest.max}</span> nodes
      </Hint>
    </div>
  );
}
