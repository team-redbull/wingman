import { describe, expect, it } from "vitest";
import type { MachineConfigs, TemplateField } from "@/types";
import type { FlavorLocks } from "./flavor-locks";
import { flavorProblems, ownerProblems, placeProblems } from "./problems";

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

const noLocks: FlavorLocks = { values: new Map(), rule: null, tuning: null };

describe("checks before the request", () => {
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
