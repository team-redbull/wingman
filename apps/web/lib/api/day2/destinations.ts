/**
 * day2's destination routes (`/api/day2/clusters`, ADR-0020): the
 * destinations, one with its charts and history, what an OCP upgrade would
 * change, a chart's values on it, and the installs, updates and removals of
 * its charts, one merge request each (ADR-0022).
 *
 * A read takes the destination's id or a bare name `mce` narrows (lib/day2.ts
 * says how); a write names the id day2 resolved it to. Writes are never
 * retried (ADR-0006): an update or a removal carries the read's
 * `last_commit_id`.
 */

import { api } from "@/lib/api-client";
import { bareNameMce, searchString } from "@/lib/day2";
import type {
  BulkBody,
  BulkResult,
  ChangeResult,
  Destination,
  DestinationCharts,
  HistoryEntry,
  InstallBody,
  MergePreviewBody,
  UpdateBody,
  UpgradeCheck,
  ValuesPreview,
} from "@/types/day2";
import { DAY2 } from "./catalog";

const CLUSTERS = `${DAY2}/clusters`;
const clusterPath = (key: string) => `${CLUSTERS}/${encodeURIComponent(key)}`;
const chartPath = (id: string, team: string, chart: string) =>
  `${clusterPath(id)}/addons/${encodeURIComponent(team)}/${encodeURIComponent(chart)}`;
/** `?mce=` for a bare name; nothing for an id. */
const narrowed = (key: string, mce?: string) => searchString({ mce: bareNameMce(key, mce) });

export const destinationsApi = {
  list: () => api.get<Destination[]>(CLUSTERS),
  one: (key: string, mce?: string) => api.get<Destination>(`${clusterPath(key)}${narrowed(key, mce)}`),
  charts: (key: string, mce?: string) => api.get<DestinationCharts>(`${clusterPath(key)}/addons${narrowed(key, mce)}`),
  /** The commits that touched the destination's folders, across team repos. */
  history: (key: string, mce?: string) => api.get<HistoryEntry[]>(`${clusterPath(key)}/history${narrowed(key, mce)}`),
  /** The version-pinned charts that would fall back to their add-on's revision at OCP version `to`. */
  upgradeCheck: (id: string, to: string) => api.get<UpgradeCheck>(`${clusterPath(id)}/upgrade-check${searchString({ to })}`),
  /** A chart's values on the destination as stored, at `version` (the inherited revision when absent). */
  valuesPreview: (id: string, team: string, chart: string, version?: string) =>
    api.get<ValuesPreview>(`${chartPath(id, team, chart)}${searchString({ version })}`),
  /** The service's merge with an edited file (ADR-0021): the web never redoes it. */
  mergePreview: (body: MergePreviewBody) => api.post<ValuesPreview>(`${DAY2}/merge-preview`, body),
  install: (id: string, team: string, chart: string, body: InstallBody) =>
    api.post<ChangeResult>(chartPath(id, team, chart), body),
  update: (id: string, team: string, chart: string, body: UpdateBody) =>
    api.put<ChangeResult>(chartPath(id, team, chart), body),
  /** A removal MR, guarded by the commit the chart was read at when the caller has one. */
  remove: (id: string, team: string, chart: string, lastCommitId?: string | null) =>
    api.del<ChangeResult>(`${chartPath(id, team, chart)}${searchString({ last_commit_id: lastCommitId ?? undefined })}`),
  /** One MR per team; `failed` lists the teams refused. */
  bulkInstall: (id: string, body: BulkBody) => api.post<BulkResult>(`${clusterPath(id)}/addons/bulk`, body),
};
