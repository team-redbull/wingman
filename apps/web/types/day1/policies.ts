// ── Platform policies (ADR-0076; docs/notes/2026-12-18-platform-policies-api.md) ──

import type { Freeze, FreezeSpec } from "./freezes";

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
  spec: { limit?: PolicyLimit; replace?: PolicyReplace; freeze?: FreezeSpec };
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
  /** `null` for a file that does not parse; a freeze is ADR-0079's. */
  kind: "limit" | "replace" | "freeze" | null;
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
  /** A replacement's (ADR-0077): done once nothing uses its `from`, and what Retire deletes; `null` for a limit. */
  retirement?: PolicyRetirement | null;
  /** A freeze's state, scope and who opened it (ADR-0079); `null` for the other kinds. */
  freeze?: Freeze | null;
}

/** A replacement that is done retires with the `from` files still in the repo, by one MR (ADR-0077). */
export interface PolicyRetirement {
  done: boolean;
  /** The `from` files still in the repo; the policy's own file goes with them. */
  files: string[];
}

/** A `cluster-nodes` limit on one cluster. */
export interface ClusterLimit {
  policy: string;
  max: number;
  /** More nodes than it allows: kept, and it cannot grow. */
  over: boolean;
}

/** A replacement the cluster still lists the `from` of. */
export interface PendingSwap {
  policy: string;
  /** What it replaces, in a few words: the config, or the hardware types. */
  source: string;
  target: string;
  deadline: string | null;
  overdue: boolean;
  network: boolean;
  nodepools: SwapOffer[];
}

/** `GET /api/day1/clusters/{name}/policies`: one cluster against the policies (admins). */
export interface ClusterPolicies {
  cluster: string;
  /** Its NodePools' replicas, summed as the chart renders them; `null` when its file does not parse. */
  nodes: number | null;
  limits: ClusterLimit[];
  /** The replacements still pending on it (absent before 3.85.0). */
  pending?: PendingSwap[];
  /** The flavor it follows: a pending replacement comes through the flavor's next version. */
  flavor?: string | null;
}

/** A replacement offered for a NodePool an edit already changes (ADR-0076). */
export interface SwapOffer {
  policy: string;
  /** The NodePool's index in the edited file. */
  nodepool: number;
  /** The NodePool the chart renders. */
  name: string;
  replaced: string[];
  added: string[];
  /** Riskier: a template that does not fit the NICs leaves nodes without network. */
  network: boolean;
}

/** `POST /api/day1/clusters/{name}/policy-swaps`. */
export interface PolicySwaps {
  offers: SwapOffer[];
  /** The edited file with the chosen offers written: what the merge request should hold. */
  content: string;
  /** The flavor the cluster follows: no offer, its next version carries the swap. */
  flavor: string | null;
  /** Why the chosen offers could not be written; `content` is then the edit as sent. */
  uneditable: string[];
}

/** The body of `POST /api/day1/clusters/{name}/policy-swaps`: `chosen` `null` takes every offer. */
export interface PolicySwapsRequest {
  content: string;
  chosen: { policy: string; nodepool: number }[] | null;
}

/** `POST /api/day1/policies/preview`. */
export interface PolicyPreview extends PolicyStatus {
  /** A policy of this name is already in the day1 repo. */
  exists: boolean;
}
