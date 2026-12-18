import { describe, expect, it } from "vitest";
import type { Entry } from "@/components/clusters/edit-nodepools/model";
import type { ScaleRun } from "@/types";
import { healthOf, livePools, poolOf, runNodepool, statusByName, zoneNames } from "./model";

const pool = (infraEnv: string, name: string, replicas: number): Entry => ({ infraEnvName: infraEnv, name, replicas });
const FILE = [
  pool("c200-mtl-az1", "c200-mtl-az1-primary", 2),
  pool("c200-mtl-az2", "c200-mtl-az2-primary", 1),
  pool("c203-mtl-az1", "c203-mtl-az1-replicas", 1),
];
const status = (name: string, ready: number, desired: number, extra: { problems?: string[]; updating?: string | null } = {}) => ({
  name,
  ready_replicas: ready,
  desired_replicas: desired,
  problems: extra.problems ?? [],
  updating: extra.updating ?? null,
});
const run = (status: string, nodepool: string | null = null): ScaleRun =>
  ({ workflow_id: "update-nodepool-x", status, phase: null, direction: null, child: null, error: null, error_type: null, result: nodepool ? { nodepool } : null }) as unknown as ScaleRun;

describe("the Nodepools tab's cards (ADR-0078)", () => {
  it("are the file's logical nodepools, each zone a NodePool it has, none at 0 offered", () => {
    const pools = livePools(FILE, ["primary", "replicas"]);
    expect(pools.map((p) => [p.name, p.types.map((t) => [t.nodeType, t.rows.map((r) => `${r.name}:${r.replicas}`)])])).toEqual([
      ["primary", [["c200-mtl", ["c200-mtl-az1-primary:2", "c200-mtl-az2-primary:1"]]]],
      ["replicas", [["c203-mtl", ["c203-mtl-az1-replicas:1"]]]],
    ]);
    expect(zoneNames(pools)).toEqual(new Set(["c200-mtl-az1-primary", "c200-mtl-az2-primary", "c203-mtl-az1-replicas"]));
    expect(poolOf(pools, "c203-mtl-az1-replicas")?.name).toBe("replicas");
    expect(poolOf(pools, "prod-lark-site1-storage")).toBeNull();
    expect(poolOf(pools, null)).toBeNull();
  });

  it("leaves an older cluster's NodePools, named by no rule, to the cards below them", () => {
    const older = [{ infraEnvName: "dell-r660-site1-128c-1024gb-5tb", replicas: 3 }, pool("c200-mtl-az1", "c200-mtl-az1-primary", 2)];
    expect(zoneNames(livePools(older, null))).toEqual(new Set(["c200-mtl-az1-primary"]));
    expect(livePools([{ infraEnvName: "dell-r660-site1-128c-1024gb-5tb", replicas: 3 }], ["primary"])).toEqual([]);
  });

  it("reads a zone's health from live status: ready, short, a problem, or updating", () => {
    expect(healthOf(undefined)).toBeNull();
    expect(healthOf(status("a", 2, 2))).toMatchObject({ tone: "ready", ready: 2, desired: 2, detail: [] });
    expect(healthOf(status("a", 1, 2))).toMatchObject({ tone: "short" });
    expect(healthOf(status("a", 2, 2, { updating: "version" }))).toMatchObject({ tone: "updating", detail: ["Updating its version"] });
    expect(healthOf(status("a", 2, 2, { problems: ["Ready: False"], updating: "config" }))).toMatchObject({
      tone: "problem",
      detail: ["Ready: False", "Updating its config"],
    });
    expect(statusByName([status("a", 1, 1)]).get("a")?.ready_replicas).toBe(1);
    expect(statusByName(undefined).size).toBe(0);
  });

  it("puts a run on its NodePool's card: its result's, else the one this page started it for", () => {
    expect(runNodepool(null, "x")).toBeNull();
    expect(runNodepool(run("running"), "c200-mtl-az2-primary")).toBe("c200-mtl-az2-primary");
    expect(runNodepool(run("running"), null)).toBeNull(); // started elsewhere: above the cards
    expect(runNodepool(run("completed", "c203-mtl-az1-replicas"), "c200-mtl-az2-primary")).toBe("c203-mtl-az1-replicas");
  });
});
