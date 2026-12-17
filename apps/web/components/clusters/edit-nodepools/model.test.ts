import { describe, expect, it } from "vitest";
import type { NodeType } from "@/types";
import { poolViews, type Entry } from "./model";

const zoned = (name: string): NodeType => ({
  name,
  zones: ["az1", "az2", "az3"].map((zone) => ({ zone, infra_env: `${name}-${zone}`, confirmed: true })),
  source: "hub",
});
const TYPES = [zoned("c200-mtl"), zoned("c203-mtl")];
const entry = (infraEnv: string, name: string, replicas?: number, extra: Entry = {}): Entry => ({ infraEnvName: infraEnv, name, ...(replicas === undefined ? {} : { replicas }), ...extra });

describe("Edit cluster's Nodepools panel (ADR-0075)", () => {
  it("lists each of the flavor's nodepools, its node types and a row per zone of the MCE's", () => {
    const entries = [entry("c200-mtl-az1", "c200-mtl-az1-primary", 2), entry("c200-mtl-az2", "c200-mtl-az2-primary", 0)];
    const { pools, others } = poolViews(entries, ["primary", "replicas"], TYPES, {});
    expect(others).toEqual([]);
    expect(pools.map((p) => [p.name, p.flavor, p.source, p.types.length])).toEqual([
      ["primary", true, 0, 1],
      ["replicas", true, null, 0],
    ]);
    expect(pools[0].types[0].rows.map((r) => [r.zone, r.name, r.index, r.replicas])).toEqual([
      ["az1", "c200-mtl-az1-primary", 0, 2],
      ["az2", "c200-mtl-az2-primary", 1, 0],
      ["az3", "c200-mtl-az3-primary", null, 0], // no NodePool: raising it adds one
    ]);
  });

  it("adds a node type's zones, none of them a NodePool yet", () => {
    const entries = [entry("c200-mtl-az1", "c200-mtl-az1-primary", 2)];
    const { pools } = poolViews(entries, ["primary"], TYPES, { primary: ["c203-mtl"] });
    expect(pools[0].types.map((t) => [t.nodeType, t.rows.map((r) => `${r.name}:${r.index}`)])).toEqual([
      ["c200-mtl", ["c200-mtl-az1-primary:0", "c200-mtl-az2-primary:null", "c200-mtl-az3-primary:null"]],
      ["c203-mtl", ["c203-mtl-az1-primary:null", "c203-mtl-az2-primary:null", "c203-mtl-az3-primary:null"]],
    ]);
  });

  it("keeps a NodePool the MCE does not list, reads a missing replicas as the template's 2, and warns on another configuration", () => {
    const entries = [
      entry("c200-mtl-az1", "c200-mtl-az1-primary", undefined, { configs: [{ name: "a" }] }),
      entry("c200-mtl-az9", "c200-mtl-az9-primary", 1, { configs: [{ name: "b" }] }),
      { infraEnvName: "dell-a", name: "prod-heron-site1-dell-b" },
    ];
    const { pools, others } = poolViews(entries, ["primary"], TYPES, {});
    expect(pools[0].types[0].rows.map((r) => [r.name, r.replicas])).toEqual([
      ["c200-mtl-az1-primary", 2],
      ["c200-mtl-az2-primary", 0],
      ["c200-mtl-az3-primary", 0],
      ["c200-mtl-az9-primary", 1],
    ]);
    expect(pools[0].differing).toEqual(["c200-mtl-az9-primary"]);
    expect(others).toEqual([2]);
  });

  it("says nothing of a flavor name an older cluster, read by position, has no NodePool of", () => {
    const derived = [{ infraEnvName: "c200-mtl-az1", replicas: 2 }];
    expect(poolViews(derived, [""], TYPES, {})).toEqual({ pools: [], others: [0] });
  });

  it("shows a name the flavor lacks apart, and a cluster with no flavor by the file's names", () => {
    const entries = [entry("c200-mtl-az1", "c200-mtl-az1-gpu", 1)];
    expect(poolViews(entries, ["primary"], TYPES, {}).pools.map((p) => [p.name, p.flavor])).toEqual([["primary", true], ["gpu", false]]);
    expect(poolViews(entries, null, null, {}).pools.map((p) => [p.name, p.types[0].rows.length])).toEqual([["gpu", 1]]);
  });
});

describe("Edit cluster's rows and an unzoned InfraEnv", () => {
  it("lists the node type's InfraEnv with no zone as one more row, its NodePool named <InfraEnv>-<name>", () => {
    const types: NodeType[] = [{ ...zoned("c200-mtl"), zones: [{ zone: null, infra_env: "c200-mtl", confirmed: true }, ...zoned("c200-mtl").zones] }];
    const { pools } = poolViews([entry("c200-mtl-az1", "c200-mtl-az1-primary", 2)], ["primary"], types, {});
    expect(pools[0].types[0].rows.map((r) => [r.zone, r.infraEnv, r.name, r.index])).toEqual([
      [null, "c200-mtl", "c200-mtl-primary", null],
      ["az1", "c200-mtl-az1", "c200-mtl-az1-primary", 0],
      ["az2", "c200-mtl-az2", "c200-mtl-az2-primary", null],
      ["az3", "c200-mtl-az3", "c200-mtl-az3-primary", null],
    ]);
  });
});
