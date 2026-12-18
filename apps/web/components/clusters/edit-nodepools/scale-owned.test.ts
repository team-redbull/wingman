import { describe, expect, it } from "vitest";
import { load } from "@/lib/infra-envs";
import { entriesOf, poolViews, type Entry } from "./model";
import { ownedRow, scaleOwned } from "./scale-owned";

const pool = (infraEnv: string, replicas: number, name = `${infraEnv}-primary`): Entry => ({ infraEnvName: infraEnv, name, replicas });
const rows = (entries: Entry[], base: Entry[]) => {
  const owned = scaleOwned(entries, base);
  const { pools } = poolViews(entries, ["primary"], null, {});
  return pools[0].types.flatMap((t) => t.rows).map((r) => [r.name, ownedRow(r, owned)]);
};

describe("which NodePools of an edit Scale sizes (ADR-0062 decision 5, ADR-0075's 2026-12-18 amendment)", () => {
  it("is every NodePool the base file has, and none the edit adds", () => {
    const base = [pool("c200-mtl-az1", 2), pool("c200-mtl-az2", 0)];
    const edited = [pool("c200-mtl-az1", 2), pool("c200-mtl-az2", 0), pool("c200-mtl-az3", 1)];
    expect(rows(edited, base)).toEqual([
      ["c200-mtl-az1-primary", true],
      ["c200-mtl-az2-primary", true],
      ["c200-mtl-az3-primary", false],
    ]);
  });

  it("holds against a pending merge request's target branch, not its own branch", () => {
    // The MR added az3; its branch is what is edited, the target branch is what day1 holds replicas to
    const target = [pool("c200-mtl-az1", 2)];
    const branch = [pool("c200-mtl-az1", 2), pool("c200-mtl-az3", 1)];
    const owned = scaleOwned(branch, target);
    expect([...owned.indexes]).toEqual([0]);
    expect(scaleOwned(branch, branch).indexes.has(1)).toBe(true); // held to its own branch, the MR's NodePool would be Scale's
  });

  it("matches as day1's entry_key: a NodePool named after its InfraEnv is not the one the chart derived from it", () => {
    const derived: Entry = { infraEnvName: "c200-mtl-az1", replicas: 2 };
    const bySelector: Entry = { agentLabelSelector: { nodeLabelValue: "c200-mtl-az1" }, replicas: 2 };
    // The derived NodePool kept as it is, or read through its Agent selector: the same NodePool
    expect([...scaleOwned([derived], [derived]).indexes]).toEqual([0]);
    expect([...scaleOwned([derived], [bySelector]).indexes]).toEqual([0]);
    // Renamed to the InfraEnv: another NodePool, the edit's own
    expect([...scaleOwned([{ ...derived, name: "c200-mtl-az1" }], [derived]).indexes]).toEqual([]);
    // An entry naming no NodePool is matched by its position
    expect([...scaleOwned([{ replicas: 1 }], [{ replicas: 3 }]).indexes]).toEqual([0]);
  });

  it("gives a NodePool written twice to the first entry only, as day1 compares the first", () => {
    const base = [pool("c200-mtl-az1", 2)];
    expect([...scaleOwned([pool("c200-mtl-az1", 2), pool("c200-mtl-az1", 3)], base).indexes]).toEqual([0]);
  });

  it("leaves a zone with no NodePool to its stepper, unless the edit deleted the base's NodePool there", () => {
    const base = [pool("c200-mtl-az1", 2), pool("c200-mtl-az2", 0)];
    const owned = scaleOwned([base[0]], base);
    expect(ownedRow({ index: null, name: "c200-mtl-az3-primary" }, owned)).toBe(false); // an added zone
    expect(ownedRow({ index: null, name: "c200-mtl-az2-primary" }, owned)).toBe(true); // deleted: raising it would size the base's
    expect(ownedRow({ index: 0, name: "c200-mtl-az1-primary" }, owned)).toBe(true);
  });

  it("reads the texts the editor holds, a base that does not parse owning nothing", () => {
    const text = "nodepool:\n- infraEnvName: c200-mtl-az1\n  name: c200-mtl-az1-primary\n  replicas: 2\n";
    expect([...scaleOwned(entriesOf(load(text)), entriesOf(load(text))).indexes]).toEqual([0]);
    expect([...scaleOwned(entriesOf(load(text)), entriesOf(load("nodepool: ["))).indexes]).toEqual([]);
  });
});
