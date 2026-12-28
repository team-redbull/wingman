/**
 * Creating a Customer MCE and adding nodes to an MCE or a seed, through the
 * platform's workflows (ADR-0082). Admins only (403 for anyone else); both
 * starts are sent once and never retried (ADR-0006).
 */

import { api } from "@/lib/api-client";
import type { AddMceNodes, AddServersResult, CreateMce, MceRuns, MceValues, NodeCandidates, OwnNodes, StartedMceRun } from "@/types";

const mcePath = (mce: string) => `/api/day1/mces/${encodeURIComponent(mce)}`;

export const mcesApi = {
  /** Both workflows' runs, and whether each may be started here. */
  runs: () => api.get<MceRuns>("/api/day1/mce-runs"),
  /** What each Customer MCE's `values.yaml` sets: a new one starts from them. */
  values: () => api.get<MceValues[]>("/api/day1/mce-values"),
  create: (site: string, body: CreateMce) => api.post<StartedMceRun>(`/api/day1/sites/${encodeURIComponent(site)}/mces`, body),
  /** The MCE's own nodes: from its API, else its physical workers from server-scan, else unknown. */
  nodes: (mce: string) => api.get<OwnNodes>(`${mcePath(mce)}/nodes`),
  /** The free servers at the MCE's site; one that cannot be a node says why. */
  nodeCandidates: (mce: string) => api.get<NodeCandidates>(`${mcePath(mce)}/node-candidates`),
  addNodes: (mce: string, body: AddMceNodes) => api.post<AddServersResult>(`${mcePath(mce)}/nodes`, body),
};
