import { describe, expect, it } from "vitest";
import type { AuthoringPlan, DestinationImpact } from "@/types/day2";
import { acknowledgementsOf, nameIn, namesIn, plannedFile, shown } from "./model";

const impact = (cluster: string, name: string, effect: DestinationImpact["effect"]): DestinationImpact => ({
  cluster,
  name,
  kind: "hosted",
  effect,
  app_name: null,
  changes: [],
  orphaned: effect === "removed",
});

const plan = (over: Partial<AuthoringPlan>): AuthoringPlan => ({
  team: "redbull",
  action: "make-default",
  chart: "bmhgen",
  scope: "hosted-clusters",
  title: "Make bmhgen a default",
  files: [],
  reach: [],
  adopted: [],
  needs_confirmation: [],
  warnings: [],
  notes: [],
  impact: [],
  excluded: [],
  digest: "d",
  ...over,
});

describe("plannedFile", () => {
  it("shows a dry run's file as the file preview does: create, delete, or else an update", () => {
    expect(plannedFile({ action: "create", path: "a", content: "x: 1\n", previous: null })).toEqual({
      action: "create",
      path: "a",
      before: undefined,
      after: "x: 1\n",
    });
    expect(plannedFile({ action: "delete", path: "a", content: null, previous: "x: 1\n" })).toEqual({
      action: "delete",
      path: "a",
      before: "x: 1\n",
      after: undefined,
    });
    expect(plannedFile({ action: "move", path: "a", content: "y", previous: "x" }).action).toBe("update");
  });
});

describe("shown", () => {
  it("is a dash for an absent value, else the value inline", () => {
    expect(shown(null)).toBe("—");
    expect(shown(undefined)).toBe("—");
    expect(shown(false)).not.toBe("—");
  });
});

describe("nameIn", () => {
  it("names a destination by its impact, then its adoption, else its id", () => {
    const p = plan({
      impact: [impact("hosted:a", "cluster-a", "changed")],
      adopted: [{ cluster: "hosted:b", name: "cluster-b", moved: [], deleted: [], gitkeep: null, changes: [] }],
    });
    expect(nameIn(p, "hosted:a")).toBe("cluster-a");
    expect(nameIn(p, "hosted:b")).toBe("cluster-b");
    expect(nameIn(p, "hosted:c")).toBe("hosted:c");
  });
});

describe("namesIn", () => {
  it("lists destinations by name, and by id where two share a name", () => {
    const p = plan({
      impact: [impact("hosted:s1:a", "web", "changed"), impact("hosted:s2:a", "web", "changed"), impact("hosted:s1:b", "db", "changed")],
    });
    expect(namesIn(p, ["hosted:s1:b"])).toBe("db");
    expect(namesIn(p, ["hosted:s1:a", "hosted:s1:b", "hosted:s2:a"])).toBe("hosted:s1:a, db, hosted:s2:a");
    expect(namesIn(p, ["hosted:s1:a"])).toBe("web");
  });
});

describe("acknowledgementsOf", () => {
  it("splits what needs confirming into the apps that go and the ones that change", () => {
    const p = plan({
      impact: [impact("hosted:a", "a", "removed"), impact("hosted:b", "b", "changed")],
      needs_confirmation: ["hosted:a", "hosted:b", "hosted:c"],
    });
    expect(acknowledgementsOf(p)).toEqual({ removed: ["hosted:a"], changed: ["hosted:b", "hosted:c"] });
  });

  it("asks nothing when nothing needs confirming", () => {
    expect(acknowledgementsOf(plan({ impact: [impact("hosted:a", "a", "removed")] }))).toEqual({ removed: [], changed: [] });
  });
});
