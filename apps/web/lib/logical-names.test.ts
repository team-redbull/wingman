import { describe, expect, it } from "vitest";
import { byName, editGroups, flavorNames, memberName, nameOf, poolLabel } from "./logical-names";

const read = (e: { name?: string; infraEnvName?: string; zone?: string }) => ({ name: e.name, infraEnv: e.infraEnvName, zone: e.zone ?? null });
const at = (infraEnv: string, name?: string) => ({ infraEnvName: infraEnv, name: name === undefined ? infraEnv : name });

describe("a logical nodepool by its name (ADR-0075)", () => {
  it("takes a flavor's names, the empty name for one saved without", () => {
    expect(flavorNames({ structure: { nodepools: [{}, {}, {}] }, values: { nodepools: [{ name_suffix: "primary" }, {}] } })).toEqual(["primary", "", ""]);
    expect(flavorNames(null)).toBeNull();
  });

  it("reads a NodePool's name: its base, its base and a name, or none by the rule", () => {
    expect(nameOf(read(at("c200-mtl-az1")))).toBe("");
    expect(nameOf(read(at("c200-mtl-az1", "c200-mtl-az1-primary")))).toBe("primary");
    expect(nameOf(read({ infraEnvName: "hp", name: "hp-az2-gpu", zone: "az2" }))).toBe("gpu"); // split by Agent label
    expect(nameOf(read({ infraEnvName: "c200-mtl-az1" }))).toBeNull(); // the chart's derived name
    expect(nameOf(read(at("dell-a", "prod-heron-site1-dell-b")))).toBeNull();
  });

  it("groups a file by the flavor's names, across node types, each name even with no NodePool", () => {
    const entries = [at("c200-mtl-az1", "c200-mtl-az1-primary"), at("c203-mtl-az1", "c203-mtl-az1-primary"), at("c200-mtl-az2", "c200-mtl-az2-primary")];
    const pools = byName(entries, read, ["primary", "replicas"]);
    expect(pools?.map((p) => [p.name, p.types.map((t) => [t.nodeType, t.members.map((m) => [m.index, m.zone])])])).toEqual([
      ["primary", [["c200-mtl", [[0, "az1"], [2, "az2"]]], ["c203-mtl", [[1, "az1"]]]]],
      ["replicas", []],
    ]);
  });

  it("is by position when a name is not the flavor's, names repeat, or a name is not by the rule", () => {
    const named = [at("c200-mtl-az1", "c200-mtl-az1-primary")];
    expect(byName([...named, at("c200-mtl-az2", "c200-mtl-az2-gpu")], read, ["primary"])).toBeNull();
    expect(byName(named, read, ["primary", "primary"])).toBeNull();
    expect(byName([{ infraEnvName: "c200-mtl-az1" }], read, [""])).toBeNull();
    expect(byName(named, read, null)).toBeNull();
    expect(byName([], read, ["primary"])).toBeNull();
  });

  it("groups an edited file by every name it has, the flavor's first, the rest apart", () => {
    const entries = [at("c200-mtl-az1", "c200-mtl-az1-gpu"), at("dell-a", "prod-heron-site1-dell-b"), at("c200-mtl-az2", "c200-mtl-az2-primary")];
    const { pools, others } = editGroups(entries, read, ["primary", "replicas"]);
    expect(pools.map((p) => [p.name, p.flavor, p.types.flatMap((t) => t.members.map((m) => m.index))])).toEqual([
      ["primary", true, [2]],
      ["replicas", true, []],
      ["gpu", false, [0]],
    ]);
    expect(others.map((o) => o.index)).toEqual([1]);
  });

  it("says a name in a customer's words and names a NodePool of it", () => {
    expect(poolLabel("")).toBe("no name");
    expect(memberName("c200-mtl-az1", "primary")).toBe("c200-mtl-az1-primary");
    expect(memberName("c200-mtl-az1", "")).toBe("c200-mtl-az1");
  });
});
