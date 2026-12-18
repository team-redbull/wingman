/**
 * day1's platform policies (`/api/day1/policies`, ADR-0076): each policy and
 * what it finds, a preview of a new or edited one, and the merge requests
 * that create, change or remove one. An admin's only, but the change freezes
 * (ADR-0079), which everyone reads. A change is guarded
 * by the `last_commit_id` the policy was read at (ADR-0006).
 */

import { api } from "@/lib/api-client";
import type { ClusterPolicies, FreezeBoard, MRDetail, PolicyDocument, PolicyPreview, PolicyStatus, PolicySwaps, PolicySwapsRequest } from "@/types";

const POLICIES = "/api/day1/policies";

const policyPath = (name: string) => `${POLICIES}/${encodeURIComponent(name)}`;

/** `/api/day1/policies/{name}`, with `?last_commit_id=` when the read gave one. */
const guarded = (name: string, lastCommitId?: string | null) =>
  lastCommitId ? `${policyPath(name)}?last_commit_id=${encodeURIComponent(lastCommitId)}` : policyPath(name);

export const policiesApi = {
  list: () => api.get<PolicyStatus[]>(POLICIES),
  /** What the policy would find if it were saved; nothing is written. */
  preview: (document: PolicyDocument) => api.post<PolicyPreview>(`${POLICIES}/preview`, document),
  create: (document: PolicyDocument) => api.post<MRDetail>(POLICIES, document),
  update: (name: string, lastCommitId: string | null, document: PolicyDocument) =>
    api.put<MRDetail>(guarded(name, lastCommitId), document),
  remove: (name: string, lastCommitId: string | null) => api.del<MRDetail>(guarded(name, lastCommitId)),
  /** One MR deleting a done replacement and its `from` files still in the repo (ADR-0077). */
  retire: (name: string, lastCommitId: string | null) =>
    api.post<MRDetail>(`${policyPath(name)}/retire`, { last_commit_id: lastCommitId }),
  /** Every change freeze, and an admin's their MRs still open (ADR-0079): everyone's read. */
  freezes: () => api.get<FreezeBoard>("/api/day1/freezes"),
  /** One MR ending the freeze now, or removing one not started; a freeze never refuses it. */
  lift: (name: string, lastCommitId: string | null) =>
    api.post<MRDetail>(`${policyPath(name)}/lift`, { last_commit_id: lastCommitId }),
  /** One cluster against the policies; `where` is its `?site=&mce=`. */
  cluster: (name: string, where: string) =>
    api.get<ClusterPolicies>(`/api/day1/clusters/${encodeURIComponent(name)}/policies${where}`),
  /** One merge request that takes a pending replacement on every NodePool of the cluster. */
  apply: (name: string, policy: string, where: string, lastCommitId: string | null) =>
    api.post<MRDetail>(
      `/api/day1/clusters/${encodeURIComponent(name)}/policies/${encodeURIComponent(policy)}/apply${where}`,
      { last_commit_id: lastCommitId }
    ),
  /** The replacements an edit of the cluster's file may take, and the edit with the chosen ones written. */
  swaps: (name: string, where: string, body: PolicySwapsRequest) =>
    api.post<PolicySwaps>(`/api/day1/clusters/${encodeURIComponent(name)}/policy-swaps${where}`, body),
};
