import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { ErrorCode, InventoryRun, MceInventory } from "@/types";
import { firstWithPools, hardwareLabel, noZoneNote, totalAvailable, unnamedReason } from "./pools";
import { originLabel, readablePhase, runSubject, runTone, runningCount, startedAgo } from "./runs";
import { MAX_SERVERS, addRequest, isSettled, refusalTitle, startSummary, toggled } from "./start";

const mce = (name: string, site: string, overrides: Partial<MceInventory> = {}): MceInventory => ({
  site, mce: name, known: true, servers: 3, in_clusters: 1, available: 2, usable: 2,
  pools: [], infra_envs: [], infra_envs_error: null, infra_envs_from: "mce", ready: 0, needs_fix: 0, total: 0, used: 0, used_error: null, unguarded: [], ...overrides,
});

const run = (overrides: Partial<InventoryRun> = {}): InventoryRun => ({
  workflow_id: "add-server-to-mce-ocp4-prod-mce-site1-a_pool_1", status: "running",
  started_at: null, closed_at: null, mce: "ocp4-prod-mce-site1-a", infra_env: "pool", slot: 1,
  server_name: null, origin: "pool", phase: null, error: null, health_checks_waived: [], ...overrides,
});

const problem = (status: number, code: ErrorCode) =>
  new ApiError(status, { type: "x", title: "x", status, detail: "d", instance: "/", code, request_id: null, details: {} }, "x");

describe("a pool's servers by name", () => {
  it("are named by its agentLabels, else it says why not: lacking labels, or unread", () => {
    expect(unnamedReason({ server_prefix: "ocp-c200-mtl-five-", label_problems: [] })).toBeNull();
    const lacking = unnamedReason({ server_prefix: null, label_problems: ["redbull.io/site is missing"] });
    expect(lacking).toContain("(redbull.io/site is missing): the workflow refuses a pool draw into it");
    const zone = unnamedReason({ server_prefix: null, label_problems: ["topology.kubernetes.io/zone: 'AZ1' is not `az<N>` (`az1`)"] });
    expect(zone).toBe(
      "Its agentLabels cannot name a pool draw's servers or zone (topology.kubernetes.io/zone: 'AZ1' is not `az<N>` (`az1`)): the workflow refuses a pool draw into it. Fix them on the InfraEnv, or install servers by name."
    );
    expect(unnamedReason({ server_prefix: null, label_problems: [] })).toContain("could not read this InfraEnv's agentLabels");
  });
});

describe("a zoned pool's servers with no zone", () => {
  it("are said in one line, how many and that its draw never takes them; nothing for a pool with no zone", () => {
    expect(noZoneNote({ zone: "az1", no_zone: 2 })).toBe(
      "2 more free servers named for it have no zone in server-scan: a pool draw into az1 never takes them. Set their zone in server-scan to count them here."
    );
    expect(noZoneNote({ zone: "az2", no_zone: 1 })).toContain("1 more free server named for it has no zone");
    expect(noZoneNote({ zone: "az1", no_zone: 0 })).toBeNull();
    expect(noZoneNote({ zone: null, no_zone: 3 })).toBeNull();
  });
});

describe("the pools", () => {
  it("open on the first MCE, in day1's order, with something to show: servers in server-scan or InfraEnvs", () => {
    const pool = { infra_env: "p", available: 0, usable: 0, hardware: [], ready: 0, needs_fix: 0, total: 0,
                   server_prefix: "ocp-p-mtl-site1-", zone: null, no_zone: 0, label_problems: [], used: [], herzi: { ignored: false, paused: false, blocked_until: null, no_hardware_since: null } };
    expect(firstWithPools([mce("c", "site1", { known: false }), mce("a", "site1"), mce("b", "site2")])?.mce).toBe("a");
    expect(firstWithPools([mce("c", "site1", { known: false }), mce("d", "site1", { known: false, pools: [pool] })])?.mce).toBe("d");
    expect(firstWithPools([mce("c", "site1", { known: false })])?.mce).toBe("c");
    expect(firstWithPools([])).toBeUndefined();
  });

  it("label hardware as server-scan gives it, and sum the available Agents", () => {
    expect(hardwareLabel({ vendor: "dell", model: "PowerEdge R650" })).toBe("dell PowerEdge R650");
    expect(hardwareLabel({ vendor: null, model: null })).toBe("Unknown hardware");
    expect(totalAvailable([mce("a", "s"), mce("b", "s", { available: 5 })])).toBe(7);
  });
});

describe("a run", () => {
  it("never guesses who started a pool draw", () => {
    expect(originLabel("named")).toBe("Person");
    expect(originLabel("pool")).toBe("herzi or a person");
    expect(originLabel(null)).toBe("Unknown");
  });

  it("shows its server once chosen, else its slot", () => {
    expect(runSubject(run())).toBe("slot 1");
    expect(runSubject(run({ server_name: "ocp-x" }))).toBe("ocp-x");
    expect(runSubject(run({ slot: null }))).toBe("—");
  });

  it("keeps the workflow's phase, only readable, and colours its status", () => {
    expect(readablePhase("waiting-for-agent")).toBe("waiting for agent");
    expect(readablePhase(null)).toBeNull();
    expect(readablePhase("completed", "completed")).toBeNull();
    expect(["RUNNING", "completed", "TIMED_OUT", "paused"].map(runTone)).toEqual(["running", "completed", "failed", "other"]);
    expect(runningCount([run(), run({ status: "failed" })])).toBe(1);
  });

  it("says when it started in seconds, minutes, hours or days", () => {
    const now = 1_000_000_000_000;
    const hour = 3_600_000;
    expect(startedAgo(now - 2_000, now)).toBe("just now");
    expect(startedAgo(now - 12_400, now)).toBe("12 s ago");
    expect(startedAgo(now - 3 * 60_000, now)).toBe("3 min ago");
    expect(startedAgo(now - 2 * hour, now)).toBe("2 h ago");
    expect(startedAgo(now - 24 * hour + 1_000, now)).toBe("23 h ago");
    expect(startedAgo(now - 24 * hour, now)).toBe("1 d ago");
    expect(startedAgo(now - 41 * 24 * hour, now)).toBe("41 d ago");
    expect(startedAgo(now + 5_000, now)).toBe("just now");
  });
});

describe("adding servers", () => {
  it("sends a count of 1 to 20, or 1 to 20 names, and nothing else", () => {
    expect(addRequest("count", 3, [])).toEqual({ count: 3 });
    expect(addRequest("count", 0, [])).toBeNull();
    expect(addRequest("count", MAX_SERVERS + 1, [])).toBeNull();
    expect(addRequest("count", 1.5, [])).toBeNull();
    expect(addRequest("named", 3, ["a"])).toEqual({ server_names: ["a"] });
    expect(addRequest("named", 3, [])).toBeNull();
  });

  it("picks names up to the limit", () => {
    expect(toggled(["a"], "b")).toEqual(["a", "b"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
    const full = Array.from({ length: MAX_SERVERS }, (_, i) => `s${i}`);
    expect(toggled(full, "more")).toBe(full);
  });

  it("reads the per-run answer in one line", () => {
    expect(startSummary({ started: 2, already_running: 1, failed: 0, runs: [] })).toBe("2 started · 1 already running");
    expect(startSummary({ started: 0, already_running: 0, failed: 0, runs: [] })).toBe("Nothing started");
  });

  it("sends nothing more after an unanswered start, and says to look at the runs", () => {
    expect(isSettled(problem(504, "AMBIGUOUS_WRITE"))).toBe(true);
    expect(isSettled(problem(422, "VALIDATION_ERROR"))).toBe(false);
    expect(refusalTitle(problem(504, "AMBIGUOUS_WRITE"))).toMatch(/Look at the runs before sending again/);
    expect(refusalTitle(problem(502, "DEPENDENCY_UNAVAILABLE"))).toMatch(/^Nothing started/);
  });
});
