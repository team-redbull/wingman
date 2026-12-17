import type { NodeHealth } from "./nodes";

// ── The VMs a KV cluster runs (ADR-0074) ────────────────────────────────────
//
// `GET /api/day1/clusters/{name}/kv-vms?site=&mce=`, admins only: the VMs the
// KV cluster's own server-scan collector lists (manager `mgr_kubevirt_<cluster>`),
// each with where it is now. A tenant's hosted cluster is refused (422).

/**
 * Where a VM is: a node of a tenant cluster (server-scan `INSTALLED`), a spare
 * in a Customer MCE's inventory (`INSTALLED_TO_INVENTORY`), or made by
 * create-vm and not installed yet (`AVAILABLE`).
 */
export type KvVmPlace = "in_cluster" | "spare" | "not_installed";

/** A VM's size, from its name `ocp-<flavor>-kv<cpu>-<site>-<serial>`: `<cpu>` vCPUs, `<cpu> × 7.5` GiB. */
export interface KvVmSize {
  flavor: string;
  /** `kv<cpu>`. */
  size: string;
  cpus: number;
  memory_gib: number;
}

/** A cluster Wingman's day1 repo has: where its page is. */
export interface KvVmClusterRef {
  name: string;
  site: string;
  mce: string;
}

/** One VM, as server-scan lists it under the KV cluster's collector. */
export interface KvVm {
  id: string;
  name: string;
  /** Its page in server-scan's own UI (ADR-0066). */
  url: string;
  place: KvVmPlace;
  /** server-scan's `lifecycle_state`, as it says it. */
  state: string;
  /** The tenant cluster as server-scan names it (the HostedCluster or the bare clusterName); `null` unless in one. */
  cluster: string | null;
  /** That cluster in Wingman, when day1 knows it. */
  cluster_ref: KvVmClusterRef | null;
  /** The Customer MCE holding it; `null` when not installed (or unknown to server-scan). */
  mce: string | null;
  /** `null` for a name off the convention. */
  size: KvVmSize | null;
  health: NodeHealth;
  maintenance: boolean;
  stale: boolean;
  reachable: boolean;
  contested: boolean;
  contested_with: string | null;
  /** The KV cluster's node it runs on, from server-scan's list; `null` while the VM is stopped. */
  node: string | null;
  last_seen_at: string | null;
}

/** One Customer MCE's VMs: in its tenant clusters, and spare in its inventory. */
export interface KvVmMceCount {
  mce: string;
  in_clusters: number;
  spares: number;
  /** Its tenant clusters with a VM. */
  clusters: number;
}

/** One tenant cluster's VMs. */
export interface KvVmClusterCount {
  cluster: string;
  mce: string | null;
  vms: number;
}

export interface KvVmCounts {
  total: number;
  in_clusters: number;
  spares: number;
  not_installed: number;
  /** Tenant clusters with a VM. */
  clusters: number;
  /** Customer MCEs holding a VM, in a cluster or spare. */
  mces: number;
  by_mce: KvVmMceCount[];
  by_cluster: KvVmClusterCount[];
}

/** `GET /api/day1/clusters/{name}/kv-vms`. */
export interface KvClusterVms {
  cluster: string;
  hosted_cluster: string;
  /** The collector ids asked: the HostedCluster's name first, then its clusterName. */
  manager_ids: string[];
  /** Those that listed a VM. */
  matched: string[];
  /** The most VMs read per collector. */
  limit: number;
  /** server-scan had more than `limit`. */
  truncated: boolean;
  counts: KvVmCounts;
  vms: KvVm[];
}
