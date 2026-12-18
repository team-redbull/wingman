/**
 * The VMs a KV cluster runs for the tenants, and where each one is now
 * (ADR-0074): a node of a tenant cluster on a Customer MCE, available in a
 * Customer MCE's inventory, or made by create-vm and not installed yet. day1
 * reads them from server-scan, from the KV cluster's own KubeVirt collector;
 * they are an admin's (a viewer never knows of a KV cluster, ADR-0067), so a
 * viewer's page never asks.
 */

import { useQuery } from "@tanstack/react-query";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { useIsAdmin } from "@/stores/auth-store";
import type { KvClusterVms, KvVm, KvVmClusterRef, KvVmCounts, KvVmSize } from "@/types";

/** The VMs, or "off": day1 answers 501 FEATURE_DISABLED without server-scan (`SERVER_SCAN_URL`). */
export type KvVmsRead = { off: false; data: KvClusterVms } | { off: true; detail: string };

/** server-scan's KubeVirt collectors run every few hours: a minute is plenty. */
const POLL_MS = 60_000;

/**
 * `GET /clusters/{name}/kv-vms{where}`, read where it is shown (`enabled`)
 * and only for an admin. A failed read waits for its Retry and is not read
 * again by a mount (`retryOnMount`), as the Nodepools tab's read.
 */
export function useKvClusterVms(name: string, where: string, { enabled = true }: { enabled?: boolean } = {}) {
  const admin = useIsAdmin();
  return useQuery<KvVmsRead>({
    queryKey: day1Keys.clusters.kvVms(name),
    queryFn: async () => {
      try {
        return { off: false, data: await day1Api.clusters.kvVms(name, where) };
      } catch (e) {
        if (isApiError(e, "FEATURE_DISABLED")) return { off: true, detail: e.message };
        throw e;
      }
    },
    enabled: admin && enabled,
    staleTime: 30_000,
    // A problem is day1's answer (a 502 says server-scan did not answer): show it, with a retry
    retry: (count, error) => !isApiError(error) && count < 2,
    retryOnMount: false,
    refetchInterval: (query) => (query.state.data && !query.state.data.off ? POLL_MS : false),
  });
}

// ── Grouping: Customer MCE → tenant clusters and spares; then not installed ──

/** One tenant cluster's VMs; `name` is server-scan's (`null`: it names none). */
export interface KvVmClusterGroup {
  name: string | null;
  /** The cluster in Wingman, when day1 knows it: its page. */
  ref: KvVmClusterRef | null;
  vms: KvVm[];
}

/** One Customer MCE's VMs (`mce` `null`: server-scan names no MCE). */
export interface KvVmMceGroup {
  mce: string | null;
  clusters: KvVmClusterGroup[];
  spares: KvVm[];
}

export interface KvVmGroups {
  mces: KvVmMceGroup[];
  notInstalled: KvVm[];
}

const byName = (a: KvVm, b: KvVm) => a.name.localeCompare(b.name);

/** Names first, alphabetically; the unknown (`null`) last. */
function compareNames(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b);
}

/**
 * The VMs by Customer MCE, each MCE's tenant clusters then its spares, and the
 * VMs not installed yet apart. Everything is by name (MCEs, clusters, VMs),
 * so the page reads the same on every refresh; what server-scan does not name
 * comes last.
 */
export function groupKvVms(vms: readonly KvVm[]): KvVmGroups {
  type Collected = { clusters: Map<string | null, KvVmClusterGroup>; spares: KvVm[] };
  const mces = new Map<string | null, Collected>();
  const notInstalled: KvVm[] = [];
  for (const vm of vms) {
    if (vm.place === "not_installed") {
      notInstalled.push(vm);
      continue;
    }
    const mce: Collected = mces.get(vm.mce) ?? { clusters: new Map(), spares: [] };
    mces.set(vm.mce, mce);
    if (vm.place === "spare") {
      mce.spares.push(vm);
      continue;
    }
    const cluster = mce.clusters.get(vm.cluster) ?? { name: vm.cluster, ref: null, vms: [] };
    cluster.ref ??= vm.cluster_ref;
    cluster.vms.push(vm);
    mce.clusters.set(vm.cluster, cluster);
  }
  return {
    mces: [...mces.entries()]
      .sort(([a], [b]) => compareNames(a, b))
      .map(([mce, group]) => ({
        mce,
        clusters: [...group.clusters.values()]
          .sort((a, b) => compareNames(a.name, b.name))
          .map((cluster) => ({ ...cluster, vms: [...cluster.vms].sort(byName) })),
        spares: [...group.spares].sort(byName),
      })),
    notInstalled: notInstalled.sort(byName),
  };
}

// ── Words ────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The section's one line, from day1's counts: "13 VMs: 9 in 4 tenant clusters,
 * 3 available in 2 MCEs' inventories, 1 not installed yet". A part with nothing
 * in it is left out; no VM at all is "No VMs".
 */
export function kvVmSummary(counts: KvVmCounts): string {
  if (counts.total === 0) return "No VMs";
  const parts: string[] = [];
  if (counts.in_clusters > 0) {
    parts.push(
      counts.clusters > 0
        ? `${counts.in_clusters} in ${plural(counts.clusters, "tenant cluster", "tenant clusters")}`
        : `${counts.in_clusters} in tenant clusters`
    );
  }
  if (counts.spares > 0) {
    const spareMces = counts.by_mce.filter((m) => m.spares > 0).length;
    parts.push(
      spareMces > 0
        ? `${counts.spares} available in ${spareMces === 1 ? "1 MCE's inventory" : `${spareMces} MCEs' inventories`}`
        : `${counts.spares} available`
    );
  }
  if (counts.not_installed > 0) parts.push(`${counts.not_installed} not installed yet`);
  return `${plural(counts.total, "VM", "VMs")}: ${parts.join(", ")}`;
}

/** A Customer MCE's own line: "7 in 3 tenant clusters · 2 available". */
export function mceCountWords(group: KvVmMceGroup): string {
  const inClusters = group.clusters.reduce((n, c) => n + c.vms.length, 0);
  const parts: string[] = [];
  if (inClusters > 0) parts.push(`${inClusters} in ${plural(group.clusters.length, "tenant cluster", "tenant clusters")}`);
  if (group.spares.length > 0) parts.push(`${group.spares.length} available`);
  return parts.join(" · ");
}

const GIB = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** "kv32 · 32 vCPU · 240 GiB" (`<cpu> × 7.5` GiB, so kv1 is 7.5 GiB). */
export function kvVmSizeWords(size: KvVmSize): string {
  return `${size.size} · ${size.cpus} vCPU · ${GIB.format(size.memory_gib)} GiB`;
}

/** The VMs whose name, tenant cluster, MCE or KV node holds `query` (any case); all for an empty one. */
export function filterKvVms(vms: readonly KvVm[], query: string): KvVm[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [...vms];
  return vms.filter((vm) =>
    [vm.name, vm.cluster, vm.cluster_ref?.name, vm.mce, vm.node].some((text) => text?.toLowerCase().includes(wanted))
  );
}
