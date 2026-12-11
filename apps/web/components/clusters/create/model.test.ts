import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { ErrorCode } from "@/types/problem";
import type { CreateClusterRequest, Placement, PlacementCandidate, SpecAddon, TemplateField } from "@/types";
import type { FlavorLocks } from "./flavor-locks";
import {
  addonKey, collectOverrides, describeFailure, emptyItemLike, fieldProblemsOf, formProblems, joinWords, overriddenMce, placeFailure,
  placedSummary, placementFor, placementMissing, reviewIdentity, sitePlaceholder, startingOverrides, unchangedSince, versionChoice,
  versionPlaceholder, versionSource, whereProblems, yamlOverrides, yamlSeed, yamlText, yamlValue, type WhereCheck,
} from "./model";

const problem = (status: number, code: ErrorCode, details: Record<string, unknown> = {}) =>
  new ApiError(status, { type: "x", title: "x", status, detail: "d", instance: "/", code, request_id: null, details }, "x");

const candidate = (over: Partial<PlacementCandidate>): PlacementCandidate =>
  ({ mce: "ocp4-prod-mce-site1-a", eligible: true, picked: false, ...over }) as PlacementCandidate;

const placement = (over: Partial<Placement> = {}): Placement =>
  ({ site: "site1", env: "prod", version: "4.18.22", pick: "ocp4-prod-mce-site1-a", candidates: [], ...over }) as Placement;

const noLocks: FlavorLocks = { values: new Map(), rule: null, tuning: null };

const addon = (name: string, overrideable: SpecAddon["overrideable"] = []): SpecAddon =>
  ({ team: "sre", name, version: "1.0.0", overrideable });

describe("a failed preview or create", () => {
  it("says a taken name, a changed pick, a changed flavor, a missing site and a refusal each its own way", () => {
    expect(describeFailure(problem(409, "ALREADY_EXISTS"), "create")).toMatchObject({ title: "This cluster name is taken" });
    expect(describeFailure(problem(409, "REVISION_CONFLICT", { pick: "ocp4-prod-mce-site1-b" }), "preview")).toMatchObject({
      title: "Wingman's pick changed",
      hint: expect.stringContaining("Wingman now picks ocp4-prod-mce-site1-b"),
    });
    expect(describeFailure(problem(409, "REVISION_CONFLICT"), "preview")).toMatchObject({
      title: "The flavor changed since you opened it", reloadSpec: true,
    });
    expect(describeFailure(problem(422, "VALIDATION_ERROR"), "preview").kind).toBe("server");
    expect(describeFailure(problem(422, "VALIDATION_ERROR"), "preview")).toMatchObject({
      title: "The cluster file could not be rendered: fix the following",
    });
    expect(describeFailure(problem(404, "NOT_FOUND"), "create")).toMatchObject({
      title: "The merge request was not opened", hint: expect.stringContaining("no longer exists"),
    });
    expect(describeFailure(problem(502, "AMBIGUOUS_WRITE"), "create")).toMatchObject({
      title: expect.stringContaining("may or may not have been made"),
    });
  });

  it("places day1's problems at the fields the form drew, with the values sent, and lists the rest", () => {
    const schema: TemplateField[] = [{ name: "owner_mador", type: "string", required: true }];
    const error = problem(422, "VALIDATION_ERROR", { problems: ["owner_mador: not a number", "nodepool[0]: a file key"] });
    const placed = placeFailure(error, schema, { owner_mador: "x1" });
    expect(placed).toMatchObject({ byField: { owner_mador: ["not a number"] }, rest: ["nodepool[0]: a file key"], placed: 1 });
    expect(placed?.values).toEqual({ owner_mador: "x1" });
    expect(placeFailure(problem(422, "VALIDATION_ERROR", { problems: ["nodepool[0]: a file key"] }), schema, {})).toBeNull();
    expect(placeFailure(problem(409, "ALREADY_EXISTS"), schema, {})).toBeNull();
  });

  it("sums up what went to the fields under the rest", () => {
    expect(placedSummary({ byField: {}, byEntry: {}, rest: [], placed: 1 })).toEqual(["One problem is marked at the fields above."]);
    expect(placedSummary({ byField: {}, byEntry: {}, rest: [], placed: 3 })).toEqual(["3 problems are marked at the fields above."]);
    expect(placedSummary({ byField: {}, byEntry: {}, rest: ["a"], placed: 2 })).toEqual(["a", "And 2 more, marked at the fields they are about."]);
  });

  it("shows day1's problem at a field only while it holds what was sent, and an owner's as typed", () => {
    const placed = { byField: { owner_anaf: ["too long"], owner_merkaz: ["empty"] }, byEntry: {}, rest: [], placed: 2, values: { owner_anaf: "1", owner_merkaz: "" } };
    const form = { owner_anaf: "1", owner_merkaz: "7", owner_mador: "x" };
    expect(unchangedSince(placed, form, "owner_anaf")).toBe(true);
    expect(unchangedSince(placed, form, "owner_merkaz")).toBe(false);
    expect(unchangedSince(undefined, form, "owner_anaf")).toBe(false);
    expect(fieldProblemsOf(placed, form, { owner_mador: "Digits 0-9 only, like 1234", owner_anaf: "x" })).toEqual({
      owner_anaf: ["too long", "x"],
      owner_mador: ["Digits 0-9 only, like 1234"],
    });
  });
});

describe("where the cluster goes", () => {
  it("joins words as a sentence does", () => {
    expect(joinWords([])).toBe("");
    expect(joinWords(["the site"])).toBe("the site");
    expect(joinWords(["the site", "prod or prep", "the OpenShift version"])).toBe("the site, prod or prep and the OpenShift version");
  });

  it("names what placement waits for", () => {
    expect(placementMissing("", "", "")).toEqual(["the site", "prod or prep", "the OpenShift version"]);
    expect(placementMissing("site1", "prod", "")).toEqual(["the OpenShift version"]);
    expect(placementMissing("site1", "prod", "4.18.22")).toEqual([]);
  });

  it("takes placement's answer only for the question asked", () => {
    const answer = placement();
    expect(placementFor(answer, "site1", "prod", "4.18.22")).toBe(answer);
    expect(placementFor(answer, "site1", "prep", "4.18.22")).toBeUndefined();
    expect(placementFor(answer, "site1", "prod", "4.17.1")).toBeUndefined();
    expect(placementFor(undefined, "site1", "prod", "4.18.22")).toBeUndefined();
  });

  it("counts an admin's other MCE only while it is eligible and not the pick", () => {
    const answer = placement({
      candidates: [
        candidate({ mce: "a", picked: true }),
        candidate({ mce: "b" }),
        candidate({ mce: "c", eligible: false }),
      ],
    });
    expect(overriddenMce("b", answer)).toBe("b");
    expect(overriddenMce("a", answer)).toBeNull();
    expect(overriddenMce("c", answer)).toBeNull();
    expect(overriddenMce(null, answer)).toBeNull();
    expect(overriddenMce("b", undefined)).toBeNull();
  });

  it("says in the site list that the sites load, failed, or are none", () => {
    expect(sitePlaceholder(true, false, 0)).toBe("Loading sites…");
    expect(sitePlaceholder(false, true, 0)).toBe("Sites could not be loaded");
    expect(sitePlaceholder(false, false, 0)).toBe("No sites in the day1 repo");
    expect(sitePlaceholder(false, false, 2)).toBe("Select site…");
  });

  it("says under the version where it comes from: the flavor's preset, or the env's MCEs", () => {
    const preset = { value: "4.18.22", source: "preset by spec web" };
    expect(versionSource({ chosenVersion: null, versionDefault: preset }, "site1", "prod")).toBe("Becomes the file's mastertag; preset by spec web.");
    expect(versionSource({ chosenVersion: "4.17.1", versionDefault: preset }, "site1", "prod")).toBe(
      "Becomes the file's mastertag. The releases the prod MCEs on site1 can host, from the day1 repo's upgrade/ folder."
    );
    expect(versionSource({ chosenVersion: null, versionDefault: null }, "site1", "")).toBe(
      "Becomes the file's mastertag. Only releases some MCE of the site and environment can host are offered."
    );
  });

  it("says in the version list what to choose first, or why there is nothing to choose", () => {
    expect(versionPlaceholder("", "", false, false, 0)).toBe("Choose a site first");
    expect(versionPlaceholder("site1", "", false, false, 0)).toBe("Choose prod or prep first");
    expect(versionPlaceholder("site1", "prod", true, false, 0)).toBe("Loading versions…");
    expect(versionPlaceholder("site1", "prod", false, true, 0)).toBe("The versions could not be listed");
    expect(versionPlaceholder("site1", "prod", false, false, 0)).toBe("No prod MCE on site1 hosts a version");
    expect(versionPlaceholder("site1", "prod", false, false, 2)).toBe("Select OpenShift version…");
  });

  it("shows the person's version while offered, else the flavor's preset when some MCE hosts it", () => {
    const offered = ["4.18.22", "4.17.1"];
    expect(versionChoice(offered, true, "4.18.22-x86_64", "web", null)).toEqual({
      versionDefault: { value: "4.18.22", source: "preset by spec web" },
      presetNotOffered: false,
      chosenVersion: null,
      ocpVersion: "4.18.22",
    });
    expect(versionChoice(offered, true, "4.18.22", "web", "4.17.1")).toMatchObject({ chosenVersion: "4.17.1", ocpVersion: "4.17.1" });
    // A choice made for another site or env, which these candidates do not host, does not count
    expect(versionChoice(offered, true, undefined, "web", "4.16.0")).toMatchObject({ chosenVersion: null, ocpVersion: "" });
    expect(versionChoice(offered, true, "4.12.0", "web", null)).toMatchObject({ versionDefault: null, presetNotOffered: true, ocpVersion: "" });
    // Not said before the versions are read for this site and env
    expect(versionChoice([], false, "4.12.0", "web", null).presetNotOffered).toBe(false);
    expect(versionChoice(offered, true, "  ", "web", null).presetNotOffered).toBe(false);
  });
});

describe("the review's checks", () => {
  const where: WhereCheck = {
    site: "site1", env: "prod", name: "ocp4-prod-web-site1-a", version: "4.18.22",
    placementFailed: false, placement: placement(), mce: "ocp4-prod-mce-site1-a", overridden: null, pick: "ocp4-prod-mce-site1-a", reason: "",
  };

  it("asks for every empty choice, and checks the MCE only once site, env and version are chosen", () => {
    expect(whereProblems(where)).toEqual([]);
    expect(whereProblems({ ...where, site: "", env: "", name: "", version: "", placement: undefined })).toEqual([
      "Choose a site", "Choose the environment: prod or prep", "Enter a cluster name", "Choose an OpenShift version",
    ]);
  });

  it("refuses without an MCE: placement failed, still picking, none can take it, or another without a reason", () => {
    expect(whereProblems({ ...where, placementFailed: true, placement: undefined })).toEqual(["Wingman could not pick the MCE: try again, under MCE"]);
    expect(whereProblems({ ...where, placement: undefined })).toEqual(["Wingman is still picking the MCE"]);
    expect(whereProblems({ ...where, mce: "" })).toEqual(["No prod MCE on site1 can take this cluster: see MCE"]);
    expect(whereProblems({ ...where, mce: "b", overridden: "b" })).toEqual([
      "Say why b instead of Wingman's pick ocp4-prod-mce-site1-a, under MCE",
    ]);
    expect(whereProblems({ ...where, mce: "b", overridden: "b", reason: "closer to the data" })).toEqual([]);
  });

  it("never sends without the template's inputs, and names each required input left empty", () => {
    const schema: TemplateField[] = [{ name: "owner_mador", type: "string", required: true }];
    const check = { schema, form: {}, locks: noLocks, nodeTypes: undefined, catalog: undefined, configsLoading: false };
    expect(formProblems({ ...check, schemaState: "failed" })[0]).toBe(
      "The cluster template's inputs could not be loaded: reload the page to try again"
    );
    expect(formProblems({ ...check, schemaState: "loading", schema: [] })).toEqual(["The cluster template's inputs are still loading"]);
    expect(formProblems({ ...check, schemaState: "read" })).toEqual(["Owner Mador is required"]);
    expect(formProblems({ ...check, schemaState: "read", form: { owner_mador: "12a" } })).toEqual([
      "Owner Mador: Digits 0-9 only, like 1234",
    ]);
    expect(formProblems({ ...check, schemaState: "read", schema: [], configsLoading: true })).toEqual([
      "The machine configs are still loading",
    ]);
  });
});

describe("the add-on overrides", () => {
  it("start from each add-on's declared defaults, nested", () => {
    const addons = [
      addon("logging", [{ path: "retention.days", type: "integer", default: 7 }, { path: "tier", type: "string" }]),
      addon("bare"),
    ];
    expect(startingOverrides(addons)).toEqual({ "sre/logging": { retention: { days: 7 } } });
  });

  it("send the fields' values without blanks, or the YAML as typed, and refuse YAML that is not a mapping", () => {
    const addons = [addon("a"), addon("b"), addon("c"), addon("d")];
    const { overrides, problems } = collectOverrides(addons, {
      overrides: { "sre/a": { x: "", y: { z: "1" } }, "sre/d": { gone: "" } },
      modes: { "sre/b": "yaml", "sre/c": "yaml" },
      yamlText: { "sre/b": "replicas: 2\n", "sre/c": "- one\n" },
    });
    expect(overrides).toEqual({ "sre/a": { y: { z: "1" } }, "sre/b": { replicas: 2 } });
    expect(problems).toEqual(["sre/c: the values must be a YAML mapping"]);
    const broken = collectOverrides([addon("a")], { overrides: {}, modes: { "sre/a": "yaml" }, yamlText: { "sre/a": "a: [" } });
    expect(broken.problems[0]).toMatch(/^sre\/a: the values are not valid YAML \(/);
  });

  it("are keyed team/name", () => {
    expect(addonKey(addon("logging"))).toBe("sre/logging");
  });

  it("keep an override field's typed YAML as text until it parses to the field's shape", () => {
    expect(yamlText("a: [", ["x"])).toBe("a: [");
    expect(yamlText(["x"], ["x"])).toBe("- x\n");
    expect(yamlValue("- a\n- b\n", "array")).toEqual(["a", "b"]);
    expect(yamlValue("a: 1\n", "array")).toBe("a: 1\n");
    expect(yamlValue("a: 1\n", "object")).toEqual({ a: 1 });
    expect(yamlValue("- a\n", "object")).toBe("- a\n");
    expect(yamlValue("a: [", "object")).toBe("a: [");
  });

  it("add a list item shaped like the first, each key empty of its type", () => {
    expect(emptyItemLike([{ name: "x", port: 80, tls: true, hosts: ["a"], extra: null }, "ignored"])).toEqual({
      name: "", port: 0, tls: false, hosts: [], extra: "",
    });
    expect(emptyItemLike(["a"])).toBe("");
    expect(emptyItemLike([])).toBe("");
  });

  it("seed the Full Values editor from the overrides, else the chart's defaults, and read it back as a mapping only", () => {
    expect(yamlSeed({ a: 1 }, { b: 2 })).toBe("a: 1\n");
    expect(yamlSeed({}, { b: 2 })).toBe("b: 2\n");
    expect(yamlSeed({}, {})).toBe("");
    expect(yamlOverrides("a: 1\n")).toEqual({ a: 1 });
    expect(yamlOverrides("- a\n")).toBeNull();
    expect(yamlOverrides("a: [")).toBeNull();
    expect(yamlOverrides("")).toBeNull();
  });
});

describe("the review dialog", () => {
  const request: CreateClusterRequest = {
    name: "ocp4-prod-web-site1-a", site: "site1", mce: "ocp4-prod-mce-site1-b", spec_name: "web", spec_version: "1.0.0",
    variables: { openshift_release_version: "4.18.22" },
  };

  it("says who chose the MCE: Wingman, or the person over its pick with the reason", () => {
    expect(reviewIdentity(request)).toEqual([
      ["Cluster Name", "ocp4-prod-web-site1-a"], ["Site", "site1"], ["MCE", "ocp4-prod-mce-site1-b"], ["OpenShift", "4.18.22"],
    ]);
    expect(reviewIdentity({ ...request, placement: { pick: "ocp4-prod-mce-site1-b", reason: null } })[3]).toEqual(["Chosen by", "Wingman's pick"]);
    expect(reviewIdentity({ ...request, placement: { pick: "ocp4-prod-mce-site1-a", reason: "closer" } })[3]).toEqual([
      "Chosen by", "You, over Wingman's pick ocp4-prod-mce-site1-a: closer",
    ]);
  });
});
