import { describe, expect, it } from "vitest";
import type { ConfigItem, ConfigUsedBy, PolicyStatus } from "@/types";
import { attentionItems, canDelete, changedAgo, filterConfigs, shownName, unusedCount, usedBySummary } from "./configs";

const NOBODY: ConfigUsedBy = { clusters: [], flavors: [], merge_requests: [], policies: [], defaults: false };

const config = (path: string, patch: Partial<ConfigItem> = {}): ConfigItem => ({
  kind: "machine-config",
  name: path.split("/").pop() ?? path,
  cluster: null,
  path,
  state: "unused",
  used_by: NOBODY,
  replaced_by: [],
  deleting: null,
  last_change: null,
  ...patch,
});

const USED = config("mc-files/ring.bu", {
  name: "ring",
  state: "used",
  used_by: {
    clusters: [{ name: "ocp4-prod-lark-site1", site: "site1", mce: "m", nodepools: [] }],
    flavors: [{ name: "agent-gpu", versions: ["1.0.0"] }, { name: "agent-dell", versions: [] }],
    merge_requests: [],
    policies: ["ring-v1"],
    defaults: true,
  },
});
const LEFT = config("tuning/prod-swift-site1/tuned-a.yaml", { kind: "tuning-variant", name: "tuned-a", cluster: "prod-swift-site1", state: "orphaned" });
const DELETING = config("mc-files/old.bu", { deleting: { repo: "day1", iid: 4, title: "t", web_url: "u" } });
const ALL = [USED, config("mc-files/huge.bu"), LEFT, DELETING];

const policy = (name: string, patch: Partial<PolicyStatus>): PolicyStatus => ({
  name, kind: "replace", summary: "", policy: null, last_commit_id: null, load_error: null, load_problems: [], problems: [],
  measured: 0, over: [], unmeasured: null, on_from: [], flavors: [], defaults: false, overdue: false, ...patch,
});
const limit = (measure: "cluster-nodes" | "mce-servers", over: string[]): PolicyStatus =>
  policy(`max-${measure}`, {
    kind: "limit",
    policy: { apiVersion: "wingman.io/v1", kind: "Policy", metadata: { name: "x" }, spec: { limit: { measure, max: 1 } } },
    over: over.map((name) => ({ name, site: "s", mce: "m", count: 2 })),
  });

describe("a config row's words (ADR-0077)", () => {
  it("say who uses it, a cluster's own profile by its cluster, and Delete only for one nothing uses", () => {
    expect(usedBySummary(USED)).toBe("1 cluster · 2 flavors · 1 policy · defaults");
    expect(usedBySummary(config("x"))).toBe("");
    expect(shownName(LEFT)).toBe("prod-swift-site1/tuned-a");
    expect([USED, LEFT, DELETING].map(canDelete)).toEqual([false, true, false]);
    expect(unusedCount(ALL)).toBe(2);
    expect(unusedCount(undefined)).toBeUndefined();
  });

  it("say when the file last changed in a few words", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    const ago = (days: number) => changedAgo(new Date(now - days * 86_400_000).toISOString(), now);
    expect([0, 1, 5, 20, 90, 800].map(ago)).toEqual(["today", "yesterday", "5 days ago", "2 weeks ago", "3 months ago", "2 years ago"]);
  });
});

describe("the filters", () => {
  it("show the unused only, and search names, paths and who uses them", () => {
    expect(filterConfigs(ALL, "unused", "").map((c) => c.path)).toEqual([ALL[1].path, LEFT.path, DELETING.path]);
    expect(filterConfigs(ALL, "all", "SWIFT")).toEqual([LEFT]);
    expect(filterConfigs(ALL, "all", "agent-gpu")).toEqual([USED]);
    expect(filterConfigs(ALL, "unused", "agent-gpu")).toEqual([]);
  });
});

describe("the Attention card's items", () => {
  it("count the unused configs, what is over a limit, and the replacements done or overdue", () => {
    const policies = [
      limit("cluster-nodes", ["a", "b"]),
      limit("mce-servers", ["m1"]),
      policy("done", { retirement: { done: true, files: [] } }),
      policy("late", { overdue: true }),
      policy("late-but-done", { overdue: true, retirement: { done: true, files: [] } }),
    ];
    const items = attentionItems(ALL, policies);
    expect(items.map((i) => [i.id, i.count, i.label, i.href, i.tone])).toEqual([
      ["unused-configs", 2, "unused configs", "/configs?show=unused", "warning"],
      ["clusters-over", 2, "clusters over a node limit", "/policies", "warning"],
      ["mces-over", 1, "MCE over a server limit", "/policies", "warning"],
      ["replacements-done", 2, "replacements done", "/policies", "quiet"],
      ["replacements-overdue", 1, "overdue replacement", "/policies", "warning"],
    ]);
    expect(items[0].hint).toContain("1 is left by deleted clusters.");
  });

  it("leave out what has nothing, and what was not read", () => {
    expect(attentionItems(undefined, undefined)).toEqual([]);
    expect(attentionItems([USED], [])).toEqual([]);
  });
});

describe("the change freezes on the Attention card (ADR-0079)", () => {
  it("counts the active and the upcoming ones, active first", () => {
    const freeze = (name: string, state: "active" | "upcoming" | "ended") =>
      ({ name, kind: "freeze", freeze: { state }, over: [], retirement: null, overdue: false, policy: null }) as unknown as PolicyStatus;
    const items = attentionItems([], [freeze("freeze-a", "active"), freeze("freeze-b", "upcoming"), freeze("freeze-c", "upcoming"), freeze("freeze-d", "ended")]);
    expect(items.map((i) => [i.id, i.count, i.label, i.tone])).toEqual([
      ["freezes-active", 1, "active freeze", "danger"],
      ["freezes-upcoming", 2, "upcoming freezes", "quiet"],
    ]);
  });
});
