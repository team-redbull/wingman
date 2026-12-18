// ── Platform policies (ADR-0076; docs/notes/2026-12-18-platform-policies-api.md) ──

/** What a limit counts: a cluster's replicas summed, or the servers server-scan registers to an MCE. */
export type PolicyMeasure = "cluster-nodes" | "mce-servers";

export interface PolicyLimit {
  measure: PolicyMeasure;
  max: number;
}

export interface PolicyReplace {
  machineConfig?: { from: string; to: string };
  networkConfig?: { fromHardware: string[]; toHardware: string };
  /** `YYYY-MM-DD`. */
  deadline?: string;
}

/** `policies/<name>.yaml`, in its file's shape: sent and returned as the file names it. */
export interface PolicyDocument {
  apiVersion: "wingman.io/v1";
  kind: "Policy";
  metadata: { name: string; description?: string };
  spec: { limit?: PolicyLimit; replace?: PolicyReplace };
}

/** A cluster or an MCE over a limit. */
export interface PolicyCounted {
  name: string;
  site: string;
  mce: string;
  count: number;
}

/** A cluster still on a replacement's `from`, and the NodePools that list it. */
export interface PolicyOnFrom {
  cluster: string;
  site: string;
  mce: string;
  nodepools: string[];
  /** Its flavor: the swap comes through the flavor's next version. */
  flavor: string | null;
}

/** `GET /api/day1/policies`: one policy file, and what it finds today. */
export interface PolicyStatus {
  name: string;
  /** `null` for a file that does not parse. */
  kind: "limit" | "replace" | null;
  /** The rule in a few words: `cluster-nodes ≤ 40`, `a → b by 2027-03-31`. */
  summary: string;
  policy: PolicyDocument | null;
  last_commit_id: string | null;
  load_error: string | null;
  load_problems: string[];
  /** What `mc-files/` says against it: it loads, but a save is refused. */
  problems: string[];
  measured: number;
  over: PolicyCounted[];
  /** Why a limit was not measured (server-scan not answering). */
  unmeasured: string | null;
  on_from: PolicyOnFrom[];
  flavors: string[];
  defaults: boolean;
  overdue: boolean;
}

/** A `cluster-nodes` limit on one cluster. */
export interface ClusterLimit {
  policy: string;
  max: number;
  /** More nodes than it allows: kept, and it cannot grow. */
  over: boolean;
}

/** `GET /api/day1/clusters/{name}/policies`: one cluster against the policies (admins). */
export interface ClusterPolicies {
  cluster: string;
  /** Its NodePools' replicas, summed as the chart renders them; `null` when its file does not parse. */
  nodes: number | null;
  limits: ClusterLimit[];
}

/** `POST /api/day1/policies/preview`. */
export interface PolicyPreview extends PolicyStatus {
  /** A policy of this name is already in the day1 repo. */
  exists: boolean;
}
