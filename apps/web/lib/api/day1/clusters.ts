/**
 * day1's cluster routes (`/api/day1/clusters`): the list, one cluster's file
 * and what is read beside it, and the merge requests that change it.
 *
 * `where` is the `?site=&mce=` query a page reads the cluster with
 * (`clusterQuery` in lib/clusters.ts, or `""`); it is sent as given, so each
 * caller keeps the URL it always sent. Writes are never retried (ADR-0006):
 * they carry the read's `last_commit_id`.
 */

import { api } from "@/lib/api-client";
import type {
  ClusterDetail,
  ClusterDrift,
  ClusterLiveStatus,
  ClusterNetworkRead,
  ClusterPreview,
  ClusterStatus,
  CreateClusterRequest,
  DriftSummaryItem,
  FlavorAddons,
  KvClusterVms,
  MRDetail,
  ModifyClusterRequest,
  NameSuggestion,
  ProvisionRun,
  SpecCommit,
  SyncPreview,
  SyncPreviewRequest,
  SyncRequest,
  SyncResult,
} from "@/types";

const CLUSTERS = "/api/day1/clusters";

/** `/api/day1/clusters/{name}`, the name encoded. */
export const clusterPath = (name: string) => `${CLUSTERS}/${encodeURIComponent(name)}`;

/** The hub a live-status read or stream is for: an admin's `?mce=`; without it day1 reads the cluster's folder (ADR-0068). */
const onMce = (mce: string | null) => (mce ? `?mce=${encodeURIComponent(mce)}` : "");

export const clustersApi = {
  list: () => api.get<ClusterStatus[]>(CLUSTERS),
  driftSummary: () => api.get<DriftSummaryItem[]>(`${CLUSTERS}/drift-summary`),
  /** Every cluster's live status in one request (501 FEATURE_DISABLED when status is off). */
  bulkStatus: (clusters: { name: string; mce?: string }[]) =>
    api.post<Record<string, ClusterLiveStatus>>(`${CLUSTERS}/bulk-status`, { clusters }),
  status: (name: string, mce: string | null) => api.get<ClusterLiveStatus>(`${clusterPath(name)}/status${onMce(mce)}`),
  /** The server-sent status stream, read with fetch() so the Authorization header can be sent. */
  statusStreamPath: (name: string, mce: string | null) => `${clusterPath(name)}/status/stream${onMce(mce)}`,
  /** A free name for a flavor on a site and MCE (ADR-0040). */
  nameSuggestion: (params: Record<string, string>) =>
    api.get<NameSuggestion>(`${CLUSTERS}/name-suggestion?${new URLSearchParams(params).toString()}`),
  preview: (request: CreateClusterRequest) => api.post<ClusterPreview>(`${CLUSTERS}/preview`, request),
  /** The provision-cluster run the create started (ADR-0042): the workflow opens the merge request. */
  create: (request: CreateClusterRequest) => api.post<ProvisionRun>(CLUSTERS, request),
  detail: (name: string, where: string) => api.get<ClusterDetail>(`${clusterPath(name)}${where}`),
  drift: (name: string, where: string) => api.get<ClusterDrift>(`${clusterPath(name)}/drift${where}`),
  /** What the cluster's flavor lists at the version it is on: those add-ons stay on it (ADR-0075, point 9). */
  flavorAddons: (name: string, where: string) => api.get<FlavorAddons>(`${clusterPath(name)}/flavor-addons${where}`),
  /** The file's commits: day1's `CommitOut`, the shape `SpecCommit` mirrors. */
  history: (name: string, where: string) => api.get<SpecCommit[]>(`${clusterPath(name)}/history${where}`),
  network: (name: string, where: string) => api.get<ClusterNetworkRead>(`${clusterPath(name)}/network${where}`),
  /** The VMs a KV cluster runs, from server-scan (admins; 501 FEATURE_DISABLED without server-scan; ADR-0074). */
  kvVms: (name: string, where: string) => api.get<KvClusterVms>(`${clusterPath(name)}/kv-vms${where}`),
  modify: (name: string, where: string, body: ModifyClusterRequest) =>
    api.patch<MRDetail>(`${clusterPath(name)}${where}`, body),
  /**
   * A delete MR, guarded by the commit the file was read at. A KV cluster's
   * needs its name typed in, `confirm` (day1 refuses it otherwise, ADR-0067).
   */
  remove: (name: string, where: string, lastCommitId: string, confirm = "") =>
    api.del<MRDetail>(
      `${clusterPath(name)}${where ? `${where}&` : "?"}last_commit_id=${encodeURIComponent(lastCommitId)}${
        confirm ? `&confirm=${encodeURIComponent(confirm)}` : ""
      }`
    ),
  syncPreview: (name: string, where: string, body: SyncPreviewRequest) =>
    api.post<SyncPreview>(`${clusterPath(name)}/sync/preview${where}`, body),
  /** The sync MR, and day2's answer for the missing add-ons it asked for once the MR was open. */
  sync: (name: string, where: string, body: SyncRequest) => api.post<SyncResult>(`${clusterPath(name)}/sync${where}`, body),
};
