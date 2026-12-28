import { describe, expect, it } from "vitest";
import type { InventoryRun } from "@/types";
import { HISTORY_STEP, RECENT_MS, moreRuns, splitRuns } from "./runs";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const MIN = 60_000;
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * MIN).toISOString();

const run = (id: string, overrides: Partial<InventoryRun> = {}): InventoryRun => ({
  workflow_id: id, status: "completed", started_at: null, closed_at: null, mce: "ocp4-prod-mce-site1-a",
  infra_env: "pool", slot: 1, server_name: null, origin: "pool", phase: null, error: null, health_checks_waived: [], ...overrides,
});
const ids = (runs: InventoryRun[]) => runs.map((r) => r.workflow_id);

describe("the runs, now and before", () => {
  it("keep under Now what still runs, whenever it started, and what started in the last hour", () => {
    const runs = [
      run("ended-2h", { started_at: at(120) }),
      run("running-3d", { status: "RUNNING", started_at: at(3 * 24 * 60) }),
      run("failed-59min", { status: "failed", started_at: at(59) }),
      run("done-60min", { started_at: at(60) }),
      run("running-no-start", { status: "running" }),
      run("ended-no-start", { status: "terminated" }),
      run("ahead", { started_at: new Date(NOW + 30_000).toISOString() }),
    ];
    const split = splitRuns(runs, NOW);
    expect(ids(split.now)).toEqual(["ahead", "failed-59min", "running-3d", "running-no-start"]);
    expect(ids(split.history)).toEqual(["done-60min", "ended-2h", "ended-no-start"]);
  });

  it("are each newest first, whatever order they came in, and read a bad start as none", () => {
    const runs = [run("b", { started_at: at(300) }), run("bad", { started_at: "yesterday" }), run("a", { started_at: at(200) }), run("c", { started_at: at(400) })];
    expect(ids(splitRuns(runs, NOW).history)).toEqual(["a", "b", "c", "bad"]);
  });

  it("move from Now to History once the hour has passed, at the clock's next tick", () => {
    const runs = [run("done", { started_at: at(50) })];
    expect(ids(splitRuns(runs, NOW).now)).toEqual(["done"]);
    expect(ids(splitRuns(runs, NOW + 10 * MIN).history)).toEqual(["done"]);
    expect(RECENT_MS).toBe(60 * MIN);
  });

  it("leave both parts empty when there are none", () => {
    expect(splitRuns([], NOW)).toEqual({ now: [], history: [] });
  });
});

describe("the older runs, trimmed", () => {
  it("add up to ten more at a time, and none once all are shown", () => {
    expect(HISTORY_STEP).toBe(10);
    expect(moreRuns(37, 10)).toBe(10);
    expect(moreRuns(37, 30)).toBe(7);
    expect(moreRuns(37, 37)).toBe(0);
    expect(moreRuns(8, 10)).toBe(0);
  });
});
