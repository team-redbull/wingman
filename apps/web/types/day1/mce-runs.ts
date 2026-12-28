// ── Creating a Customer MCE, and adding a node to an MCE or a seed (ADR-0082) ──
//
// Both start the platform's own workflows, for admins only. `Availability`
// says why not when a setting or the orchestrator is missing.

import type { Availability } from "./inventory";

/** `create`: create-upi-cluster builds a Customer MCE. `add_node`: add-server-to-upi joins a server to an MCE or a seed. */
export type MceRunKind = "create" | "add_node";

export interface MceRun {
  workflow_id: string;
  kind: MceRunKind;
  mce: string | null;
  /** The server an `add_node` run joins; `null` for a create. */
  server_name: string | null;
  status: string;
  /** The workflow's own word, passed through. */
  phase: string | null;
  error: string | null;
  /** Who asked, as the run records it. */
  requested_by: string | null;
  /** A create's day1 merge request, once the workflow has opened it: a person merges it. */
  merge_request_url: string | null;
  started_at: string | null;
  closed_at: string | null;
}

/** `GET /api/day1/mce-runs`: whether each start is available here, and both workflows' runs. */
export interface MceRuns {
  create: Availability;
  add_node: Availability;
  runs: MceRun[];
}

/** `POST /api/day1/sites/{site}/mces`; `values` is the MCE's day1 `values.yaml`, as typed. */
export interface CreateMce {
  name: string;
  values?: string;
}

/** One of the MCE's own nodes. server-scan knows no state and no pods: both `null`; the pods can also fail to be read alone. */
export interface OwnNode {
  name: string;
  role: "worker" | "infra" | "control-plane";
  state: "ready" | "not-ready" | "cordoned" | null;
  pods: number | null;
  allocatable_pods: number | null;
}

/**
 * `GET /api/day1/mces/{mce}/nodes`. `source`: the MCE's own API (`hub`, with
 * live status on), else server-scan (its physical workers only); `null` when
 * neither answered, so the nodes are unknown. `detail` says what is missing.
 */
export interface OwnNodes {
  mce: string;
  source: "hub" | "server-scan" | null;
  detail: string | null;
  nodes: OwnNode[];
}

/** A free server for a node of the MCE itself; `reason` says why it is not offered, `null` when it is. */
export interface NodeCandidate {
  name: string;
  vendor: string | null;
  model: string | null;
  health: string;
  reachable: boolean;
  site: string | null;
  reason: string | null;
}

/** `GET /api/day1/mces/{mce}/node-candidates`. */
export interface NodeCandidates {
  mce: string;
  site: string;
  servers: NodeCandidate[];
}

/** How the node's two network cards are bonded; `802.3ad` when not sent. */
export type BondMode = "802.3ad" | "active-backup";

/** `POST /api/day1/mces/{mce}/nodes`; `root_device` is the disk the install wipes. */
export interface AddMceNode {
  server_name: string;
  root_device: string;
  bond_mode?: BondMode;
}

/** Either start's `202`: the run, read back from `GET /mce-runs`. */
export interface StartedMceRun {
  workflow_id: string;
}
