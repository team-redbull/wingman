/**
 * A flavor's rollout, one MR per cluster (docs/notes/2026-11-12-flavor-rollout-api.md §2):
 * the rollout status, its clusters, the MRs it links and what a flavor MR's merge opens.
 * `mockDashboardApis` answers with these defaults; flavor-rollout.spec.ts sets its own.
 */

import type { ApprovalRollout, MergeRequestLink, RolloutCluster, RolloutStatus } from "../../types";

const NO_COUNTS: RolloutStatus["counts"] = {
  on_version: 0, merge_request_open: 0, pending: 0, needs_decision: 0, declined: 0, failed: 0, unknown: 0,
};

/** `GET /api/day1/specs/{name}/rollout`: `counts` are counted from `clusters` unless given. */
export function mockRollout(overrides: Partial<RolloutStatus> = {}): RolloutStatus {
  const clusters = overrides.clusters ?? [];
  const counts = { ...NO_COUNTS };
  for (const c of clusters) counts[c.state] += 1;
  return {
    spec_name: "agent-baseline",
    version: "1.0.0",
    running: false,
    last_run: null,
    counts,
    clusters,
    ...overrides,
  };
}

/** One cluster of a rollout, on site1's MCE, on v1.0.0, with an MR for `merge_request_open` and `declined`. */
export function mockRolloutCluster(name: string, state: RolloutCluster["state"], overrides: Partial<RolloutCluster> = {}): RolloutCluster {
  const mce = "ocp4-prod-mce-site1-a";
  return {
    name,
    site: "site1",
    mce,
    path: `sites/site1/mces/${mce}/hostedClusters/${name}.yaml`,
    from_version: "1.0.0",
    state,
    merge_request: null,
    reasons: [],
    ...overrides,
  };
}

/** A day1 MR as a rollout or an update links it. */
export function mockMergeRequestLink(iid: number, title: string): MergeRequestLink {
  return { repo: "day1", iid, title, web_url: `https://gitlab.example.com/gitops-day1/platform-config/-/merge_requests/${iid}` };
}

/** `GET /api/day1/approvals/{iid}/rollout?repo=specs`: by default an MR that gives no flavor a new version. */
export function mockApprovalRollout(overrides: Partial<ApprovalRollout> = {}): ApprovalRollout {
  return {
    applies: false,
    reason: "the merge request gives no existing flavor a new version",
    spec_name: "",
    version: null,
    current_version: null,
    following: 0,
    opens: 0,
    already_on_version: 0,
    needs_decision: [],
    rolls_nodes: [],
    removes_configs: [],
    adds_addons: [],
    ...overrides,
  };
}
