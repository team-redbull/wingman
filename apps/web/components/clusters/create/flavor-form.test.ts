import { describe, expect, it } from "vitest";
import type { FormValues } from "@/components/clusters/dynamic-variable-form";
import type { MachineConfigs, SpecEntry, TemplateField } from "@/types";
import {
  fieldPaths, flavorLocks, flavorProblems, formEntries, isConfigsPath, lookup, newNodepool, ownerProblems, placeProblems,
  presetPaths, requestVariables, ruleLockLabels, seedCreateForm, type FlavorLocks,
} from "./flavor-form";

const SCHEMA: TemplateField[] = [
  { name: "owner_mador", type: "string", required: true },
  { name: "platform", type: "string", required: false },
  {
    name: "nodepools", type: "list", required: true,
    fields: [
      { name: "infra_env", type: "string", required: true },
      { name: "replicas", type: "integer", required: true },
      { name: "configs", type: "list", required: false },
      { name: "tuning_config", type: "list", required: false },
    ],
  },
];

const CATALOG = {
  network_config: "nm-conf",
  static_configs: [{ name: "chrony", folder: "", path: "mc-files/chrony.bu" }],
  hardware_types: [{ name: "generic", template: "nm-conf-template.bu", generic: true }, { name: "r760", template: "t", generic: false }],
  nodepool_defaults: { path: "nodepool-defaults.yaml", found: true, configs: [{ name: "chrony" }, { name: "nm-conf" }], error: null, problems: [] },
  problems: [],
} as MachineConfigs;

const spec = (day1: Partial<SpecEntry["spec"]["day1"]>, enforced?: string[]): SpecEntry =>
  ({
    metadata: { name: "web", version: "1.0.0" },
    spec: { day1: { values: {}, ...day1 }, day2: { addons: [] } },
    ...(enforced ? { enforced_locks: enforced } : {}),
  }) as unknown as SpecEntry;

const noLocks: FlavorLocks = { values: new Map(), rule: null, tuning: null };

describe("paths of the form", () => {
  it("reads a value at a template-input path, and nothing at a path that is not one", () => {
    const root = { nodepools: [{ configs: [{ name: "a" }] }] };
    expect(lookup(root, "nodepools[0].configs[0].name")).toBe("a");
    expect(lookup(root, "nodepools[1].configs")).toBeUndefined();
    expect(lookup(root, "nodepools[*].configs")).toBeUndefined();
    expect(lookup(root, "nodepools.0")).toBeUndefined();
    expect(isConfigsPath("nodepools[2].configs")).toBe(true);
    expect(isConfigsPath("nodepools[2].configs[0]")).toBe(false);
  });

  it("lists every field the form draws; a config list is one field", () => {
    const paths = fieldPaths(SCHEMA, { nodepools: [{ configs: [{ name: "a" }] }, {}] });
    expect([...paths]).toEqual(expect.arrayContaining([
      "owner_mador", "nodepools", "nodepools[0].infra_env", "nodepools[0].configs", "nodepools[1].tuning_config",
    ]));
    expect(paths.has("nodepools[0].configs[0]")).toBe(false);
  });
});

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
});

describe("the form a flavor starts", () => {
  it("lays the flavor's values over its structure per nodepool, and fills the configs it leaves out", () => {
    const flavor = spec({
      structure: { nodepools: [{}, {}] },
      values: { owner_mador: "7", nodepools: [{ infra_env: "r760-mtl", configs: [{ name: "chrony" }] }] },
    });
    const seed = seedCreateForm(flavor, SCHEMA, noLocks, CATALOG);
    expect(seed.fixedNodepools).toBe(2);
    expect(seed.values.owner_mador).toBe("7");
    expect(seed.values.nodepools).toEqual([
      { infra_env: "r760-mtl", replicas: 0, configs: [{ name: "chrony" }], tuning_config: [] },
      { infra_env: "", replicas: 0, configs: [{ name: "chrony" }, { name: "nm-conf", hardware: "generic" }], tuning_config: [] },
    ]);
  });

  it("starts a new nodepool with the rule's names, the rule's tuning, and generic hardware", () => {
    const locks: FlavorLocks = { values: new Map(), rule: [{ name: "nm-conf" }], tuning: ["perf"] };
    expect(newNodepool(SCHEMA, locks, CATALOG)).toEqual({
      infra_env: "", replicas: 0, configs: [{ name: "nm-conf", hardware: "generic" }], tuning_config: ["perf"],
    });
  });

  it("calls a value a preset only when the person may change it", () => {
    const values = { owner_mador: "7", platform: "p", nodepools: [{ infra_env: "r760-mtl", configs: [{ name: "chrony" }] }] };
    const locks: FlavorLocks = { values: new Map([["platform", "p"]]), rule: [{ name: "chrony" }], tuning: null };
    expect([...presetPaths(spec({ values }), SCHEMA, locks)]).toEqual(["owner_mador", "nodepools[0].infra_env"]);
  });

  it("keeps a network entry's hardware only", () => {
    expect(formEntries([{ name: "chrony", hardware: "x" }, { name: "nm-conf", hardware: "r760" }, { name: "nm-conf" }])).toEqual([
      { name: "chrony" }, { name: "nm-conf", hardware: "r760" }, { name: "nm-conf" },
    ]);
  });
});

describe("the request", () => {
  it("sends entries as day1 reads them, tuning as names, owners as text and locked values as the flavor has them", () => {
    const locks: FlavorLocks = { values: new Map<string, unknown>([["platform", { a: 1 }]]), rule: null, tuning: null };
    const form: FormValues = {
      owner_mador: 12, platform: "typed",
      nodepools: [{ configs: [{ name: "nm-conf" }, { name: "chrony", hardware: "x" }], tuning_config: "perf", scale_down_policy: "" }],
    };
    expect(requestVariables(form, locks)).toEqual({
      owner_mador: "12", platform: { a: 1 },
      nodepools: [{ configs: [{ name: "nm-conf", hardware: null }, { name: "chrony" }], tuning_config: ["perf"] }],
    });
    expect(form.owner_mador).toBe(12);
  });

  it("checks owners as typed, and each config entry the catalogue would refuse", () => {
    expect(ownerProblems({ owner_mador: "12345678901" }, SCHEMA, noLocks)).toEqual({ owner_mador: "At most 10 digits (this is 11)" });
    expect(ownerProblems({ owner_mador: "" }, SCHEMA, noLocks)).toEqual({});
    const form = { owner_mador: "1a", nodepools: [{ configs: [{ name: "nm-conf" }, { name: "ntp" }] }] };
    expect(flavorProblems(form, SCHEMA, noLocks, CATALOG, (p) => p)).toEqual([
      "owner_mador: Digits 0-9 only, like 1234",
      "nodepools[0].configs › nm-conf: Choose the hardware type (generic, r760)",
      "nodepools[0].configs › ntp: No machine config 'ntp' in mc-files/",
    ]);
  });
});

describe("day1's problems at their fields", () => {
  const fields = new Set(["owner_mador", "nodepools", "nodepools[0].replicas", "nodepools[0].configs"]);

  it("puts each line at the longest field it starts with, an entry's at its index, and keeps the rest", () => {
    const placed = placeProblems([
      "owner_mador: not a number",
      "nodepools[0].replicas: must be 0 or more",
      "nodepools[0].configs[1]: no such file",
      "nodepools[2].replicas: no such nodepool",
      "nodepools[*].configs: the rule is broken",
      "a sentence with no path",
    ], fields);
    expect(placed.byField).toEqual({ owner_mador: ["not a number"], "nodepools[0].replicas": ["must be 0 or more"] });
    expect(placed.byEntry).toEqual({ "nodepools[0].configs": { 1: ["no such file"] } });
    expect(placed.rest).toEqual(["nodepools[2].replicas: no such nodepool", "nodepools[*].configs: the rule is broken", "a sentence with no path"]);
    expect(placed.placed).toBe(3);
  });
});
