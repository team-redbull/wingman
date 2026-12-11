/**
 * The day2 query keys, all under `day2`, by the area of the call that fills
 * each (`day2Keys.catalog.list` is what `day2Api.catalog.list` reads). They
 * serve the day1 pages too: a day1 page that prefetches a destination's
 * charts fills the entry its charts page reads. TanStack matches a key by
 * value and by prefix, so these arrays are exactly the ones lib/day2.ts
 * spelled before 3.80.3: keys.test.ts holds each to its literal.
 *
 * A team's merged or closed MR invalidates every key under `["day2"]` but
 * the reads `DAY2_TEAM_REPO_READS` leaves out (lib/approval-changes.ts).
 */

import type { InvalidateQueryFilters } from "@tanstack/react-query";
import { bareNameMce } from "@/lib/day2";

const catalog = {
  list: ["day2", "catalog"] as const,
  chartDefaults: (team: string, chart: string, version: string) =>
    ["day2", "chart-defaults", team, chart, version] as const,
  teams: ["day2", "teams"] as const,
  gitlabInfo: ["day2", "gitlab-info"] as const,
  lints: ["day2", "lints"] as const,
};

const destinations = {
  list: ["day2", "destinations"] as const,
  /** Under `list`; a bare name keeps its `mce` here, as the charts page always sent it. */
  one: (key: string, mce?: string) => ["day2", "destinations", "one", key, mce ?? ""] as const,
  charts: (key: string, mce?: string) => ["day2", "charts", key, bareNameMce(key, mce) ?? ""] as const,
  history: (key: string, mce?: string) => ["day2", "history", key, bareNameMce(key, mce) ?? ""] as const,
  upgradeCheck: (id: string, to: string) => ["day2", "upgrade-check", id, to] as const,
  /** A chart's values on a destination at `version`, with an edited `draft` (stable JSON) or as stored (`null`). */
  valuesPreview: (id: string, team: string, chart: string, version: string, draft: string | null) =>
    ["day2", "preview", id, team, chart, version, draft] as const,
  /** `merge-preview` of a destination with `override` (stable JSON) as `path` (its own file when `""`), or without one (`null`). */
  mergePreview: (id: string, team: string, chart: string, override: string | null, path = "") =>
    ["day2", "merge-preview", id, team, chart, override, path] as const,
};

const addons = {
  ofTeam: (team: string) => ["day2", "team-addons", team] as const,
  /** Under the team's (`ofTeam`). */
  detail: (team: string, chart: string) => ["day2", "team-addons", team, chart] as const,
  template: (team: string) => ["day2", "addon-template", team] as const,
  fleetDefaults: ["day2", "fleet-defaults"] as const,
};

export const day2Keys = { catalog, destinations, addons };

/** day2 reads no team merge request changes: a chart repo's own values, GitLab's info, each team's access. */
const NOT_FROM_TEAM_REPOS = new Set<unknown>(["chart-defaults", "gitlab-info", "teams"]);

/**
 * Every day2 read a team's merge request can change once it is merged or
 * closed: all but those, so a key added to `day2Keys` is refreshed too unless
 * it is listed there (lib/approval-changes.ts).
 */
export const DAY2_TEAM_REPO_READS: InvalidateQueryFilters = {
  queryKey: ["day2"],
  predicate: (query) => !NOT_FROM_TEAM_REPOS.has(query.queryKey[1]),
};
