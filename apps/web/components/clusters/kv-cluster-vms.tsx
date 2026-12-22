"use client";

import { useState } from "react";
import { Boxes, Hourglass, Info, MonitorCog, PackageOpen, RefreshCw, RotateCcw } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, NoMatches } from "@/components/common/empty-state";
import { ProblemList } from "@/components/common/problem-list";
import { SearchBox } from "@/components/common/search-box";
import { KvVmRow, TenantClusterName } from "@/components/clusters/kv-vm-row";
import { filterKvVms, groupKvVms, kvVmSummary, mceCountWords, useKvClusterVms, type KvVmMceGroup } from "@/lib/kv-vms";
import { cn } from "@/lib/utils";
import { useShownNetwork } from "@/stores/network-store";
import type { KvClusterVms as Vms, KvVm } from "@/types";

/** More VMs than this and a search box is offered. */
const SEARCH_FROM = 8;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function VmsSkeleton() {
  return (
    <div role="status" aria-label="Reading the VMs" className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="divide-y">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3">
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-64 max-w-[60%]" />
              <Skeleton className="h-3 w-40 max-w-[40%]" />
            </div>
            <Skeleton className="h-4 w-16 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A small titled block inside a card: a tenant cluster, or the VMs available in an MCE's inventory. */
function Block({ testId, title, count, children }: { testId: string; title: React.ReactNode; count: number; children: React.ReactNode }) {
  return (
    <div data-testid={testId}>
      <div className="flex items-baseline justify-between gap-3 px-4 pb-1 pt-3">
        <div className="min-w-0 break-all">{title}</div>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{plural(count, "VM", "VMs")}</span>
      </div>
      <ul className="divide-y divide-border/60">{children}</ul>
    </div>
  );
}

/** One Customer MCE: its tenant clusters, each with its VMs, then the spares in its inventory. */
function MceGroup({ group }: { group: KvVmMceGroup }) {
  const key = group.mce ?? "unknown";
  return (
    <div data-testid={`kv-vms-mce-${key}`} className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-1">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <Boxes className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          {group.mce ? <span className="break-all font-mono text-[13px]">{group.mce}</span> : <span className="text-muted-foreground">MCE unknown</span>}
        </h3>
        <span className="text-xs text-muted-foreground">{mceCountWords(group)}</span>
      </div>
      <div className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
        {group.clusters.map((cluster) => (
          <Block key={cluster.name ?? "unknown"} testId={`kv-vms-cluster-${cluster.name ?? "unknown"}`} title={<TenantClusterName group={cluster} />} count={cluster.vms.length}>
            {cluster.vms.map((vm) => (
              <KvVmRow key={vm.id} vm={vm} />
            ))}
          </Block>
        ))}
        {group.spares.length > 0 && (
          <Block
            testId={`kv-vms-spares-${key}`}
            title={
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
                <PackageOpen className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Available in the inventory
              </span>
            }
            count={group.spares.length}
          >
            {group.spares.map((vm) => (
              <KvVmRow key={vm.id} vm={vm} stateWords />
            ))}
          </Block>
        )}
      </div>
    </div>
  );
}

/** The VMs create-vm made that no MCE has installed yet: quieter, apart. */
function NotInstalled({ vms }: { vms: KvVm[] }) {
  if (vms.length === 0) return null;
  return (
    <div data-testid="kv-vms-not-installed" className="overflow-hidden rounded-xl border border-dashed bg-card/40">
      <div className="px-4 pb-1 pt-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
            <Hourglass className="h-4 w-4 shrink-0" aria-hidden />
            Not installed yet
          </h3>
          <span className="text-xs tabular-nums text-muted-foreground">{plural(vms.length, "VM", "VMs")}</span>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">Made by create-vm, in no MCE&apos;s inventory yet.</p>
      </div>
      <ul className="divide-y divide-border/60 border-t border-dashed">
        {vms.map((vm) => (
          <KvVmRow key={vm.id} vm={vm} stateWords />
        ))}
      </ul>
    </div>
  );
}

/** The VMs, grouped, behind a search when there are many. */
function Groups({ data }: { data: Vms }) {
  const [query, setQuery] = useState("");
  if (data.vms.length === 0) {
    const ids = data.manager_ids.join(" or ");
    return (
      <EmptyState
        icon={MonitorCog}
        bordered
        data-testid="kv-vms-empty"
        title="server-scan lists no VM for this KV cluster"
        description={`Its collector reports as ${ids}. VMs show here once create-vm makes them and the collector lists them.`}
      />
    );
  }
  const shown = filterKvVms(data.vms, query);
  const groups = groupKvVms(shown);
  return (
    <div className="space-y-5">
      {data.vms.length > SEARCH_FROM && (
        <SearchBox value={query} onChange={setQuery} label="Search the VMs" placeholder="Search VMs, clusters, MCEs…" className="sm:max-w-xs" testId="kv-vms-search" />
      )}
      {data.truncated && (
        <p data-testid="kv-vms-truncated" className="flex items-start gap-1.5 text-xs text-status-warning-fg">
          <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          Showing the first {data.limit.toLocaleString("en-US")} VMs server-scan lists: it has more.
        </p>
      )}
      {shown.length === 0 ? (
        <NoMatches what="VMs" onClear={() => setQuery("")} clearLabel="Clear the search" bordered />
      ) : (
        <>
          {groups.mces.map((group) => (
            <MceGroup key={group.mce ?? "unknown"} group={group} />
          ))}
          <NotInstalled vms={groups.notInstalled} />
        </>
      )}
    </div>
  );
}

/**
 * A KV cluster's Nodepools tab, below its own nodes: the VMs it runs for the
 * tenants and where each one is now (ADR-0074), read from server-scan only,
 * so it shows with live status off too. Each Customer MCE holding one lists
 * its tenant clusters (each opening its page in Wingman when the day1 repo has
 * it) and the VMs available in its inventory; the VMs not installed yet come last.
 * An admin's: the read is never sent for a viewer.
 */
export function KvClusterVms({ name, where, enabled = true }: { name: string; where: string; enabled?: boolean }) {
  const { data: read, error, isFetching, refetch } = useKvClusterVms(name, where, { enabled });
  const network = useShownNetwork();
  const data = read && !read.off ? read.data : undefined;
  return (
    <section aria-labelledby="kv-vms-title" aria-busy={!read && !error} data-testid="kv-vms" className="mt-8 space-y-4 border-t pt-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="kv-vms-title" className="text-sm font-semibold">VMs it runs</h2>
          <p
            data-testid="kv-vms-summary"
            className="mt-0.5 text-xs text-muted-foreground break-words"
            title={data?.matched.length ? `server-scan's collector: ${data.matched.join(", ")}` : undefined}
          >
            {data
              ? `${kvVmSummary(data.counts)}${data.vms.length > 0 ? ". Each name opens the VM in server-scan." : "."}`
              : "The tenants' worker VMs this KV cluster hosts, and where each one is now, as server-scan lists them."}
          </p>
        </div>
        {!read?.off && (
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching || !enabled}
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "shrink-0 text-muted-foreground")}
            aria-label="Refresh VMs"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        )}
      </div>

      {error ? (
        <div className="space-y-2" data-testid="kv-vms-error">
          <ProblemList error={error} title="The VMs could not be read from server-scan" />
          <button type="button" onClick={() => refetch()} disabled={isFetching} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <RotateCcw className={cn("h-3.5 w-3.5", isFetching && "animate-spin motion-reduce:animate-none")} aria-hidden />
            Retry
          </button>
        </div>
      ) : read?.off ? (
        <p
          data-testid="kv-vms-off"
          title={read.detail}
          className="flex items-center gap-1.5 rounded-xl border border-dashed bg-card/40 px-4 py-3 text-xs text-muted-foreground"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {network ? `${network}'s copy has no VMs; server-scan lists them` : "VMs are read from server-scan, which is not configured here (SERVER_SCAN_URL)."}
        </p>
      ) : data ? (
        <Groups data={data} />
      ) : (
        <VmsSkeleton />
      )}
    </section>
  );
}
