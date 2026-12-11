/**
 * day2's catalog routes: every team's add-ons as the catalog lists them
 * (`operators/<chart>/`), a chart's own `values.yaml`, the teams and their
 * write access (ADR-0043), GitLab's info and the lints (ADR-0023).
 */

import { api } from "@/lib/api-client";
import { searchString } from "@/lib/day2";
import type { CatalogEntry, Finding, GitLabInfo, Team } from "@/types/day2";

export const DAY2 = "/api/day2";

/** `/api/day2/addons/{team}/{addon}`, both encoded. */
export const addonPath = (team: string, chart: string) =>
  `${DAY2}/addons/${encodeURIComponent(team)}/${encodeURIComponent(chart)}`;

export const catalogApi = {
  /** Every team's catalog entries; `useCatalog` (use-catalog.ts) is its one query. */
  list: () => api.get<CatalogEntry[]>(`${DAY2}/addons`),
  /** The chart's own `values.yaml` at a chart repo branch (`HEAD` when omitted). */
  chartDefaults: (team: string, chart: string, version?: string) =>
    api.get<Record<string, unknown>>(`${addonPath(team, chart)}/values${searchString({ version })}`),
  /** Every team and whether Wingman may write to its repo. */
  teams: () => api.get<Team[]>(`${DAY2}/teams`),
  gitlabInfo: () => api.get<GitLabInfo>(`${DAY2}/gitlab-info`),
  /** Every finding, or one team's. */
  lints: (team?: string) => api.get<Finding[]>(`${DAY2}/lints${searchString({ team })}`),
};
