import { describe, expect, it } from "vitest";
import type { SpecEntry } from "@/types";
import { flavorLocks, ruleLockLabels } from "./flavor-locks";

const spec = (day1: Partial<SpecEntry["spec"]["day1"]>, enforced?: string[]): SpecEntry =>
  ({
    metadata: { name: "web", version: "1.0.0" },
    spec: { day1: { values: {}, ...day1 }, day2: { addons: [] } },
    ...(enforced ? { enforced_locks: enforced } : {}),
  }) as unknown as SpecEntry;

describe("a flavor's locks", () => {
  it("keeps only the locks day1 enforces, with the flavor's value; never a nodepool's replicas", () => {
    const locks = flavorLocks(spec(
      { values: { owner_mador: "12", nodepools: [{ replicas: 3, node_labels: { a: "b" } }] } },
      ["owner_mador", "nodepools[0].replicas", "nodepools[0].node_labels", "owner_anaf"],
    ));
    expect([...locks.values]).toEqual([["owner_mador", "12"], ["nodepools[0].node_labels", { a: "b" }]]);
    expect(locks.rule).toBeNull();
  });

  it("enforces the configs rule when every nodepool lists the same names with nm-conf once, over a position's lock", () => {
    const values = { nodepools: [{ configs: [{ name: "chrony" }, { name: "nm-conf", hardware: "r760" }] }, { configs: [{ name: "nm-conf" }, { name: "chrony" }] }] };
    const locks = flavorLocks(spec({ values }, ["nodepools[*].configs", "nodepools[0].configs"]));
    expect(locks.rule).toEqual([{ name: "chrony" }, { name: "nm-conf" }]);
    expect(locks.values.size).toBe(0);
    const disagree = { nodepools: [{ configs: [{ name: "chrony" }, { name: "nm-conf" }] }, { configs: [{ name: "nm-conf" }] }] };
    expect(flavorLocks(spec({ values: disagree }, ["nodepools[*].configs"])).rule).toBeNull();
  });

  it("falls back to locked_paths from a day1 without enforced_locks, and reads the tuning rule", () => {
    const values = { platform: "x", nodepools: [{ tuning_config: ["a"] }, { tuning_config: "a" }] };
    const locks = flavorLocks(spec({ values, locked_paths: ["platform", "nodepools[*].tuning_config"] }));
    expect(locks.values.get("platform")).toBe("x");
    expect(locks.tuning).toEqual(["a"]);
    expect(ruleLockLabels({ ...locks, rule: [{ name: "nm-conf" }] }, 2)).toEqual({
      "nodepools[0].configs": "names locked", "nodepools[0].tuning_config": "locked on every nodepool",
      "nodepools[1].configs": "names locked", "nodepools[1].tuning_config": "locked on every nodepool",
    });
  });

  it("fixes each named nodepool's name, the flavor's logical nodepool (ADR-0075); an unnamed one stays the person's", () => {
    const values = { nodepools: [{ name_suffix: "primary" }, {}, { name_suffix: " replicas " }] };
    const locks = flavorLocks(spec({ values }));
    expect([...locks.values]).toEqual([["nodepools[0].name_suffix", "primary"], ["nodepools[2].name_suffix", "replicas"]]);
  });
});
