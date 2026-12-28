"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { StatusBadge } from "@/components/clusters/status-badge";
import { ProblemList } from "@/components/common/problem-list";
import { KvClusterRow } from "@/components/infrastructure/kv-cluster-row";
import { useAllClusters } from "@/components/infrastructure/use-infrastructure";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBulkStatus } from "@/hooks/use-bulk-status";
import { clusterHref, clustersHref } from "@/lib/clusters";
import { liveStatusToPhase, type LiveStatuses } from "@/lib/live-status";
import { withoutArch } from "@/lib/release-tags";
import { isSeed } from "@/lib/workspaces";
import type { ClusterStatus, Mce } from "@/types";
import { Section } from "./parts";

/** More than these are on the clusters list, one click away; a seed's KV clusters are all here. */
const SHOWN = 8;

function ClusterRow({ cluster, status }: { cluster: ClusterStatus; status: LiveStatuses | undefined }) {
  const live = status?.[cluster.name];
  const phase = live && liveStatusToPhase(live);
  return (
    <li>
      <Link
        href={clusterHref(cluster)} data-testid="mce-cluster"
        className="group flex items-center gap-3 px-4 py-2.5 outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span className="min-w-0 flex-1 font-mono text-[13px] font-medium break-all">{cluster.name}</span>
        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{cluster.mastertag ? withoutArch(cluster.mastertag) : "—"}</span>
        {phase && phase !== "Unknown" && <StatusBadge phase={phase} />}
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
      </Link>
    </li>
  );
}

/** The clusters the MCE hosts, or a seed's KV clusters: each opens its own page. */
export function MceClusters({ mce }: { mce: Mce }) {
  const all = useAllClusters();
  const mine = (all.data ?? []).filter((c) => c.site === mce.site && c.mce === mce.name)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const status = useBulkStatus(all.data ? mine : undefined);
  const seed = isSeed(mce);
  const shown = seed ? mine : mine.slice(0, SHOWN);
  return (
    <Section
      title={seed ? "KV clusters" : "Clusters"} count={all.data && mine.length} testId="mce-clusters"
      action={!seed && mine.length > SHOWN && (
        <Link href={clustersHref({ site: mce.site, mce: mce.name })} className={buttonVariants({ variant: "ghost", size: "sm" })}>See all</Link>
      )}
    >
      {all.isLoading ? (
        <div className="space-y-2 p-4"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-full" /></div>
      ) : all.error && !all.data ? (
        <div className="p-4"><ProblemList error={all.error} title="The clusters could not be read" /></div>
      ) : mine.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">None yet.</p>
      ) : (
        <ul className="divide-y">
          {shown.map((cluster) => seed
            ? <KvClusterRow key={cluster.name} cluster={cluster} status={status.data} />
            : <ClusterRow key={cluster.name} cluster={cluster} status={status.data} />)}
        </ul>
      )}
    </Section>
  );
}
