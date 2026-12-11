import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Each call sends the method, path and body the pages sent before 3.80.3,
 * when they built the path with lib/day2.ts and called lib/api-client
 * themselves: the e2e mocks and day2's routes see the same requests.
 */
const sent: { method: string; path: string; body?: unknown }[] = [];
const record = (method: string) => (path: string, body?: unknown) => {
  sent.push(body === undefined ? { method, path } : { method, path, body });
  return Promise.resolve(undefined);
};
vi.mock("@/lib/api-client", () => ({
  api: { get: record("GET"), post: record("POST"), put: record("PUT"), del: record("DELETE") },
}));

const { day2Api } = await import("./index");

const HOSTED = "hosted:site1:prod:mce-a:ocp4-prod-a-site1";
const HOSTED_PATH = "/api/day2/clusters/hosted%3Asite1%3Aprod%3Amce-a%3Aocp4-prod-a-site1";
const BARE = "ocp4-prod-a-site1";
const BODY = { any: "body" } as never;
const ADDON = "/api/day2/addons/redbull/bmhgen";

type Case = [string, () => Promise<unknown>, string, string, unknown?];

const cases: Case[] = [
  // catalog
  ["catalog.list", () => day2Api.catalog.list(), "GET", "/api/day2/addons"],
  ["catalog.chartDefaults", () => day2Api.catalog.chartDefaults("red team", "a/b", "1.0"), "GET", "/api/day2/addons/red%20team/a%2Fb/values?version=1.0"],
  ["catalog.chartDefaults (HEAD)", () => day2Api.catalog.chartDefaults("redbull", "bmhgen"), "GET", `${ADDON}/values`],
  ["catalog.teams", () => day2Api.catalog.teams(), "GET", "/api/day2/teams"],
  ["catalog.gitlabInfo", () => day2Api.catalog.gitlabInfo(), "GET", "/api/day2/gitlab-info"],
  ["catalog.lints", () => day2Api.catalog.lints(), "GET", "/api/day2/lints"],
  ["catalog.lints (team)", () => day2Api.catalog.lints("redbull"), "GET", "/api/day2/lints?team=redbull"],
  // destinations
  ["destinations.list", () => day2Api.destinations.list(), "GET", "/api/day2/clusters"],
  ["destinations.one (bare)", () => day2Api.destinations.one(BARE, "mce-a"), "GET", `/api/day2/clusters/${BARE}?mce=mce-a`],
  ["destinations.one (id)", () => day2Api.destinations.one(HOSTED, "mce-a"), "GET", HOSTED_PATH],
  ["destinations.charts (bare)", () => day2Api.destinations.charts(BARE, "mce-a"), "GET", `/api/day2/clusters/${BARE}/addons?mce=mce-a`],
  ["destinations.charts (id)", () => day2Api.destinations.charts(HOSTED, "mce-a"), "GET", `${HOSTED_PATH}/addons`],
  ["destinations.charts (no mce)", () => day2Api.destinations.charts(BARE), "GET", `/api/day2/clusters/${BARE}/addons`],
  ["destinations.history (bare)", () => day2Api.destinations.history(BARE, "mce-a"), "GET", `/api/day2/clusters/${BARE}/history?mce=mce-a`],
  ["destinations.history (id)", () => day2Api.destinations.history(HOSTED), "GET", `${HOSTED_PATH}/history`],
  ["destinations.upgradeCheck", () => day2Api.destinations.upgradeCheck(HOSTED, "4.17.0"), "GET", `${HOSTED_PATH}/upgrade-check?to=4.17.0`],
  ["destinations.valuesPreview", () => day2Api.destinations.valuesPreview(HOSTED, "redbull", "bmhgen", "release-1"), "GET", `${HOSTED_PATH}/addons/redbull/bmhgen?version=release-1`],
  ["destinations.valuesPreview (inherited)", () => day2Api.destinations.valuesPreview(HOSTED, "redbull", "bmhgen"), "GET", `${HOSTED_PATH}/addons/redbull/bmhgen`],
  ["destinations.mergePreview", () => day2Api.destinations.mergePreview(BODY), "POST", "/api/day2/merge-preview", BODY],
  ["destinations.install", () => day2Api.destinations.install(HOSTED, "redbull", "bmhgen", BODY), "POST", `${HOSTED_PATH}/addons/redbull/bmhgen`, BODY],
  ["destinations.update", () => day2Api.destinations.update(HOSTED, "redbull", "bmhgen", BODY), "PUT", `${HOSTED_PATH}/addons/redbull/bmhgen`, BODY],
  ["destinations.remove", () => day2Api.destinations.remove(HOSTED, "redbull", "bmhgen", "abc123"), "DELETE", `${HOSTED_PATH}/addons/redbull/bmhgen?last_commit_id=abc123`],
  ["destinations.remove (no commit)", () => day2Api.destinations.remove(HOSTED, "redbull", "bmhgen", null), "DELETE", `${HOSTED_PATH}/addons/redbull/bmhgen`],
  ["destinations.bulkInstall", () => day2Api.destinations.bulkInstall(HOSTED, BODY), "POST", `${HOSTED_PATH}/addons/bulk`, BODY],
  // addons
  ["addons.ofTeam", () => day2Api.addons.ofTeam("redbull"), "GET", "/api/day2/teams/redbull/addons"],
  ["addons.detail", () => day2Api.addons.detail("redbull", "bmhgen"), "GET", "/api/day2/teams/redbull/addons/bmhgen"],
  ["addons.template", () => day2Api.addons.template("redbull"), "GET", "/api/day2/teams/redbull/addon-template"],
  ["addons.fleetDefaults", () => day2Api.addons.fleetDefaults(), "GET", "/api/day2/fleet-defaults"],
  ["addons.fleetDefaults (team)", () => day2Api.addons.fleetDefaults("redbull"), "GET", "/api/day2/fleet-defaults?team=redbull"],
];

/** Each authoring write: its method and path; `preview` adds `?dry_run=true`, `open` sends the same. */
const writes: [string, { preview: (b: never) => Promise<unknown>; open: (b: never) => Promise<unknown> }, string, string][] = [
  ["createAddon", day2Api.authoring.createAddon("redbull"), "POST", "/api/day2/addons/redbull"],
  ["editAddon", day2Api.authoring.editAddon("redbull", "bmhgen"), "PUT", ADDON],
  ["makeDefault", day2Api.authoring.makeDefault("redbull", "bmhgen", "hosted-clusters"), "POST", `${ADDON}/defaults/hosted-clusters`],
  ["editDefault", day2Api.authoring.editDefault("redbull", "bmhgen", "mces"), "PUT", `${ADDON}/defaults/mces`],
  [
    "destinationValues",
    day2Api.authoring.destinationValues("redbull", "bmhgen", "hosted-clusters", HOSTED),
    "PUT",
    `${ADDON}/defaults/hosted-clusters/destinations/hosted%3Asite1%3Aprod%3Amce-a%3Aocp4-prod-a-site1/values`,
  ],
  ["envValues", day2Api.authoring.envValues("redbull", "bmhgen", "upi", "prod"), "PUT", `${ADDON}/defaults/upi/envs/prod/values`],
  ["addPin", day2Api.authoring.addPin("redbull", "bmhgen"), "POST", `${ADDON}/ocp-versions`],
  ["changePin", day2Api.authoring.changePin("redbull", "bmhgen", "4.16.27"), "PUT", `${ADDON}/ocp-versions/4.16.27`],
  ["removePin", day2Api.authoring.removePin("redbull", "bmhgen", "4.16.27"), "DELETE", `${ADDON}/ocp-versions/4.16.27`],
  ["mceInstalls", day2Api.authoring.mceInstalls("redbull", "bmhgen"), "POST", `${ADDON}/mce-installs`],
];

beforeEach(() => {
  sent.length = 0;
});

describe("day2Api", () => {
  it.each(cases)("%s sends what the page sent", async (_label, call, method, path, body) => {
    await call();
    expect(sent).toEqual([body === undefined ? { method, path } : { method, path, body }]);
  });

  it.each(writes)("authoring.%s previews with ?dry_run=true, then opens with the same body", async (_label, write, method, path) => {
    await write.preview(BODY);
    await write.open(BODY);
    expect(sent).toEqual([
      { method, path: `${path}?dry_run=true`, body: BODY },
      { method, path, body: BODY },
    ]);
  });
});
