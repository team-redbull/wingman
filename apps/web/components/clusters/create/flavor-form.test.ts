import { describe, expect, it } from "vitest";
import type { FormValues } from "@/components/clusters/dynamic-variable-form";
import type { MachineConfigs, SpecEntry, TemplateField } from "@/types";
import type { FlavorLocks } from "./flavor-locks";
import { formEntries, newNodepool, presetPaths, requestVariables, seedCreateForm } from "./flavor-form";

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
});
