import { describe, expect, it } from "vitest";
import type { Mce, MceRun } from "@/types";
import {
  runStep, runTime, duration, mceValuesProblem, nameProblem, namesBeingCreated, newMceName, shownCreates, siteChoices,
} from "./new-mce";

const mce = (name: string, site: string, extra: Partial<Mce> = {}): Mce => ({
  name, site, kind: "mce", env: "prod", letter: null, zone: null, follows_convention: true, naming_problems: [],
  default_mastertag: null, hub_version: null, cluster_count: 0, stray_files: [], problems: [], ...extra,
});
const seed = (name: string, site: string, zone: string | null) => mce(name, site, { kind: "seed", zone, letter: "a" });

const MCES = [
  mce("ocp4-prod-mce-site1-a", "site1", { letter: "a" }),
  mce("ocp4-prep-mce-site1-c", "site1", { letter: "c" }),
  // An off-convention name day1 reads no letter from: its last segment still counts
  mce("ocp4-mce-site1-b", "site1"),
  mce("ocp4-mce-workflow-test", "site1"),
  seed("ocp4-prod-seed-site1-az2-a", "site1", "az2"),
  mce("ocp4-prod-mce-site10-a", "site10", { letter: "a" }),
  mce("ocp4-prod-mce-site2-a", "site2", { letter: "a" }),
];

const NOW = Date.parse("2026-12-27T12:00:00Z");
const MIN = 60_000;
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();
const run = (overrides: Partial<MceRun> = {}): MceRun => ({
  workflow_id: `create-upi-cluster-${overrides.mce ?? "ocp4-prod-mce-site1-d"}`, kind: "create", mce: "ocp4-prod-mce-site1-d",
  server_name: null, pool: null, status: "running", phase: "installing", error: null, requested_by: "alice", merge_request_url: null,
  started_at: ago(42), closed_at: null, ...overrides,
});

describe("a new Customer MCE's name (ADR-0082)", () => {
  it("offers day1's sites and those with an MCE-level folder, once each, in natural order", () => {
    expect(siteChoices(["site3", "site1"], MCES)).toEqual(["site1", "site2", "site3", "site10"]);
    expect(siteChoices([], MCES)).toEqual(["site1", "site2", "site10"]);
  });

  it("takes the next free letter among the site's Customer MCEs, whatever their lifecycle, never a seed's", () => {
    // a, b and c are taken at site1 (the seed's a does not count)
    expect(newMceName(MCES, "site1", "test")).toBe("ocp4-test-mce-site1-d");
    expect(newMceName(MCES, "site2", "prod")).toBe("ocp4-prod-mce-site2-b");
    expect(newMceName(MCES, "site3", "prep")).toBe("ocp4-prep-mce-site3-a");
  });

  it("leaves out a letter a running create holds: its folder is not in day1 until the merge", () => {
    const runs = [
      run(), run({ mce: "ocp4-prod-mce-site2-b", status: "failed" }),
      run({ kind: "add_node", mce: "ocp4-prod-mce-site1-e", server_name: "ocp-r650-mtl-site1-dlfake0811" }),
    ];
    expect(namesBeingCreated(runs)).toEqual(["ocp4-prod-mce-site1-d"]);
    expect(newMceName(MCES, "site1", "prep", namesBeingCreated(runs))).toBe("ocp4-prep-mce-site1-e");
    expect(newMceName(MCES, "site2", "prod", namesBeingCreated(runs))).toBe("ocp4-prod-mce-site2-b");
    // site10's are not site1's
    expect(newMceName([], "site1", "prod", ["ocp4-prod-mce-site10-a"])).toBe("ocp4-prod-mce-site1-a");
  });

  it("has no name once a site's 26 letters are taken", () => {
    const full = [..."abcdefghijklmnopqrstuvwxyz"].map((letter) => mce(`ocp4-prod-mce-site1-${letter}`, "site1", { letter }));
    expect(newMceName(full, "site1", "prod")).toBeNull();
  });

  it("refuses a name longer than the workflow takes, with its length", () => {
    expect(nameProblem("a".repeat(27))).toBeNull();
    expect(nameProblem("a".repeat(28))).toBe("28 characters; the workflow takes at most 27, so this site's name is too long.");
  });

  it("takes no values, or a mapping the workflow's limit allows, and says what is wrong otherwise", () => {
    expect(mceValuesProblem("")).toBeNull();
    expect(mceValuesProblem("mastertag: 4.20.44-x86_64\n")).toBeNull();
    expect(mceValuesProblem("- a\n")).toBe("A values file must be a mapping (key: value)");
    expect(mceValuesProblem("a: [1")).toContain("Invalid YAML");
    expect(mceValuesProblem(`a: ${"x".repeat(65_536)}`)).toContain("at most 65536");
  });
});

describe("the creates above the list", () => {
  it("are those running and those that ended in the last day, newest first, never a node's", () => {
    const runs = [
      run({ mce: "old", status: "completed", started_at: ago(26 * 60), closed_at: ago(24 * 60) }),
      run({ mce: "done", status: "completed", started_at: ago(25 * 60), closed_at: ago(23 * 60) }),
      run({ mce: "long", started_at: ago(3 * 24 * 60) }),
      run({ mce: "node", kind: "add_node" }),
      run({ mce: "failed", status: "failed", started_at: ago(90), closed_at: ago(10) }),
    ];
    expect(shownCreates(runs, NOW).map((r) => r.mce)).toEqual(["failed", "done", "long"]);
    expect(shownCreates([], NOW)).toEqual([]);
  });

  it("keep one per MCE, its newest: a create started again replaces the one that failed", () => {
    const again = [run({ status: "failed", started_at: ago(300), closed_at: ago(200) }), run({ started_at: ago(5) })];
    expect(shownCreates(again, NOW)).toEqual([again[1]]);
  });

  it("say their step in the workflow's own words", () => {
    expect(runStep(run({ phase: null }))).toBe("Starting");
    expect(runStep(run({ phase: "awaiting-merge" }))).toBe("Awaiting merge");
    expect(runStep(run({ phase: "registering-argocd" }))).toBe("Registering argocd");
    expect(runStep(run({ status: "completed", phase: "completed" }))).toBe("Created");
    expect(runStep(run({ status: "completed", kind: "add_node" }))).toBe("Joined");
    expect(runStep(run({ status: "failed" }))).toBe("Failed while installing");
    expect(runStep(run({ status: "timed_out", phase: "registering-argocd" }))).toBe("Timed out while registering argocd");
    expect(runStep(run({ status: "failed", phase: "failed" }))).toBe("Failed");
  });

  it("say how long: running so far, or what they took and when they ended", () => {
    expect(runTime(run(), NOW)).toBe("42 min");
    expect(runTime(run({ started_at: ago(172), closed_at: ago(60) }), NOW)).toBe("took 1 h 52 min, ended 1 h ago");
    expect(runTime(run({ started_at: null }), NOW)).toBeNull();
    expect([0.5, 60, 24 * 60, 51 * 60].map((m) => duration(m * MIN))).toEqual(["under a minute", "1 h", "1 d", "2 d 3 h"]);
  });
});
