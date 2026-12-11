import { describe, expect, it } from "vitest";
import { day2Keys } from "./keys";

/**
 * Each key equals, value for value, the literal lib/day2.ts spelled before
 * 3.80.1 (the right column, as `day2Keys.<name>` built it there). TanStack
 * matches by value and by prefix, so an equal array keeps every
 * invalidation and prefetch hitting what it did.
 */
const HOSTED = "hosted:site1:prod:mce-a:ocp4-prod-a-site1";
const BARE = "ocp4-prod-a-site1";

const cases: [string, readonly unknown[], unknown[]][] = [
  // catalog
  ["catalog.list", day2Keys.catalog.list, ["day2", "catalog"]],
  ["catalog.chartDefaults", day2Keys.catalog.chartDefaults("redbull", "bmhgen", "1.0.0"), ["day2", "chart-defaults", "redbull", "bmhgen", "1.0.0"]],
  ["catalog.teams", day2Keys.catalog.teams, ["day2", "teams"]],
  ["catalog.gitlabInfo", day2Keys.catalog.gitlabInfo, ["day2", "gitlab-info"]],
  ["catalog.lints", day2Keys.catalog.lints, ["day2", "lints"]],
  // destinations
  ["destinations.list", day2Keys.destinations.list, ["day2", "destinations"]],
  // The charts page spelled it inline: [...day2Keys.destinations, "one", key, mce ?? ""]
  ["destinations.one (bare, mce)", day2Keys.destinations.one(BARE, "mce-a"), ["day2", "destinations", "one", BARE, "mce-a"]],
  ["destinations.one (id, mce)", day2Keys.destinations.one(HOSTED, "mce-a"), ["day2", "destinations", "one", HOSTED, "mce-a"]],
  ["destinations.one (no mce)", day2Keys.destinations.one(BARE), ["day2", "destinations", "one", BARE, ""]],
  ["destinations.charts (bare, mce)", day2Keys.destinations.charts(BARE, "mce-a"), ["day2", "charts", BARE, "mce-a"]],
  ["destinations.charts (id: mce is noise)", day2Keys.destinations.charts(HOSTED, "mce-a"), ["day2", "charts", HOSTED, ""]],
  ["destinations.charts (no mce)", day2Keys.destinations.charts(HOSTED), ["day2", "charts", HOSTED, ""]],
  ["destinations.history (bare, mce)", day2Keys.destinations.history(BARE, "mce-a"), ["day2", "history", BARE, "mce-a"]],
  ["destinations.history (id)", day2Keys.destinations.history(HOSTED, "mce-a"), ["day2", "history", HOSTED, ""]],
  ["destinations.upgradeCheck", day2Keys.destinations.upgradeCheck(HOSTED, "4.17.0"), ["day2", "upgrade-check", HOSTED, "4.17.0"]],
  // Was day2Keys.preview
  [
    "destinations.valuesPreview",
    day2Keys.destinations.valuesPreview(HOSTED, "redbull", "bmhgen", "", null),
    ["day2", "preview", HOSTED, "redbull", "bmhgen", "", null],
  ],
  [
    "destinations.mergePreview",
    day2Keys.destinations.mergePreview(HOSTED, "redbull", "bmhgen", '{"a":1}', "values-prod.yaml"),
    ["day2", "merge-preview", HOSTED, "redbull", "bmhgen", '{"a":1}', "values-prod.yaml"],
  ],
  [
    "destinations.mergePreview (own file)",
    day2Keys.destinations.mergePreview(HOSTED, "redbull", "bmhgen", null),
    ["day2", "merge-preview", HOSTED, "redbull", "bmhgen", null, ""],
  ],
  // addons (were teamAddons, addonDetail, addonTemplate, fleetDefaults)
  ["addons.ofTeam", day2Keys.addons.ofTeam("redbull"), ["day2", "team-addons", "redbull"]],
  ["addons.detail", day2Keys.addons.detail("redbull", "bmhgen"), ["day2", "team-addons", "redbull", "bmhgen"]],
  ["addons.template", day2Keys.addons.template("redbull"), ["day2", "addon-template", "redbull"]],
  ["addons.fleetDefaults", day2Keys.addons.fleetDefaults, ["day2", "fleet-defaults"]],
];

describe("day2Keys", () => {
  it.each(cases)("%s equals the literal it replaces", (_label, key, literal) => {
    expect(key).toStrictEqual(literal);
  });

  it("keeps the prefixes reads are grouped by", () => {
    const startsWith = (key: readonly unknown[], prefix: readonly unknown[]) => prefix.every((part, i) => key[i] === part);
    expect(startsWith(day2Keys.destinations.one(BARE), day2Keys.destinations.list)).toBe(true);
    expect(startsWith(day2Keys.addons.detail("redbull", "bmhgen"), day2Keys.addons.ofTeam("redbull"))).toBe(true);
  });
});
