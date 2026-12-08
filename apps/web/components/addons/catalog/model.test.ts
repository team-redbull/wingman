import { describe, expect, it } from "vitest";
import type { CatalogEntry, FleetDefault, Team } from "@/types/day2";
import {
  byTeam, cardCounts, catalogSummary, needleOf, revisionLabel, shortRepoUrl, teamFleetDefaults, visibleEntries,
} from "./model";

const entry = (team: string, name: string, over: Partial<CatalogEntry> = {}): CatalogEntry =>
  ({ team, name, available_versions: [], current_version: "HEAD", default_values: {}, warnings: [], ...over }) as CatalogEntry;
const team = (name: string) => ({ name }) as Team;
const fleetDefault = (t: string, chart: string) => ({ team: t, chart }) as FleetDefault;

const catalog = [entry("web", "nginx"), entry("data", "postgres"), entry("web", "redis"), entry("data", "kafka")];
const names = (entries: CatalogEntry[]) => entries.map((e) => `${e.team}/${e.name}`);

describe("the add-on catalog model", () => {
  it("names HEAD by the default branch it is, once the branches are known", () => {
    expect(revisionLabel(entry("web", "nginx", { available_versions: ["main", "v2"] }))).toBe("HEAD (main)");
    expect(revisionLabel(entry("web", "nginx"))).toBe("HEAD");
    expect(revisionLabel(entry("web", "nginx", { current_version: "v2", available_versions: ["main"] }))).toBe("v2");
  });

  it("sorts by name either way, or by team then name", () => {
    expect(names(visibleEntries(catalog, null, "", "name-asc"))).toEqual(["data/kafka", "web/nginx", "data/postgres", "web/redis"]);
    expect(names(visibleEntries(catalog, null, "", "name-desc"))).toEqual(["web/redis", "data/postgres", "web/nginx", "data/kafka"]);
    expect(names(visibleEntries(catalog, null, "", "team-asc"))).toEqual(["data/kafka", "data/postgres", "web/nginx", "web/redis"]);
  });

  it("finds a chart by its name or its team's, in any case, and keeps to one team when asked", () => {
    expect(needleOf("  ReDiS ")).toBe("redis");
    expect(names(visibleEntries(catalog, null, needleOf("ReD"), "name-asc"))).toEqual(["web/redis"]);
    expect(names(visibleEntries(catalog, null, "data", "name-asc"))).toEqual(["data/kafka", "data/postgres"]);
    expect(names(visibleEntries(catalog, "web", "", "name-asc"))).toEqual(["web/nginx", "web/redis"]);
    expect(visibleEntries(catalog, null, "", "name-asc")).not.toBe(catalog);
  });

  it("lists every team without a search, and only the matching ones with one", () => {
    const teams = [team("web"), team("data"), team("empty")];
    expect([...byTeam(visibleEntries(catalog, null, "", "name-asc"), teams, null, "").keys()]).toEqual(["data", "web", "empty"]);
    expect(byTeam([], teams, null, "").get("empty")).toEqual([]);
    expect([...byTeam([], teams, "empty", "").keys()]).toEqual(["empty"]);
    const searched = byTeam(visibleEntries(catalog, null, "redis", "name-asc"), teams, null, "redis");
    expect([...searched.keys()]).toEqual(["web"]);
  });

  it("keeps a team's fleet defaults that match the search by chart or team", () => {
    const fleet = [fleetDefault("web", "logging"), fleetDefault("web", "metrics"), fleetDefault("data", "logging")];
    expect(teamFleetDefaults(fleet, "web", "").map((fd) => fd.chart)).toEqual(["logging", "metrics"]);
    expect(teamFleetDefaults(fleet, "web", "metr").map((fd) => fd.chart)).toEqual(["metrics"]);
    expect(teamFleetDefaults(fleet, "web", "web")).toHaveLength(2);
    expect(teamFleetDefaults(undefined, "web", "")).toEqual([]);
  });

  it("sums the catalog up, and counts a card's versions and Sig values", () => {
    expect(catalogSummary(catalog)).toBe("4 charts across 2 teams");
    expect(catalogSummary([entry("web", "nginx", { warnings: [{}] as CatalogEntry["warnings"] })])).toBe("1 chart across 1 team · 1 with warnings");
    expect(cardCounts(entry("web", "nginx", { available_versions: ["main"], default_values: { a: 1, b: { c: 2 } } }))).toBe("1 version · 2 Sig values");
    expect(shortRepoUrl("https://gitlab.example/web/helm-charts/nginx.git")).toBe("gitlab.example/web/helm-charts/nginx.git");
  });
});
