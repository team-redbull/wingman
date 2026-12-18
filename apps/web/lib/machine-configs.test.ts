import { describe, expect, it } from "vitest";
import type { MachineConfigs } from "@/types";
import { defaultConfigs, hardwareOptions, replacementOf } from "./machine-configs";

const CATALOG: MachineConfigs = {
  network_config: "nm-conf",
  static_configs: [
    { name: "workers-chrony-configuration", folder: "", path: "mc-files/workers-chrony-configuration.bu" },
    { name: "worker-ntp-configuration", folder: "", path: "mc-files/worker-ntp-configuration.bu" },
  ],
  hardware_types: [
    { name: "generic", template: "mc-files/templates/nm-conf-template.bu", generic: true },
    { name: "dell", template: "mc-files/templates/nm-conf-template-dell.bu", generic: false },
  ],
  nodepool_defaults: {
    path: "nodepool-defaults.yaml",
    found: true,
    configs: [{ name: "nm-conf", hardware: "dell" }, { name: "workers-chrony-configuration" }, { name: "worker-ntp-configuration" }],
    error: null,
    problems: [],
  },
  problems: [],
  replacements: [
    { policy: "chrony-to-ntp", kind: "machine-config", from: "workers-chrony-configuration", to: "worker-ntp-configuration", deadline: null },
    { policy: "generic-network", kind: "network-config", from: "dell", to: "generic", deadline: "2027-06-30" },
  ],
};

describe("what a replacement policy replaces (ADR-0076)", () => {
  it("is found for a static config by name and for a network entry by its hardware", () => {
    expect(replacementOf(CATALOG, { name: "workers-chrony-configuration" })?.to).toBe("worker-ntp-configuration");
    expect(replacementOf(CATALOG, { name: "nm-conf", hardware: "dell" })?.policy).toBe("generic-network");
    expect(replacementOf(CATALOG, { name: "nm-conf", hardware: "generic" })).toBeUndefined();
    expect(replacementOf(CATALOG, { name: "dell" })).toBeUndefined();
    expect(replacementOf({ ...CATALOG, replacements: undefined }, { name: "workers-chrony-configuration" })).toBeUndefined();
  });

  it("is not offered for a new pick, only kept on the entry that has it", () => {
    expect(hardwareOptions(CATALOG).map((o) => o.value)).toEqual(["generic"]);
    const kept = hardwareOptions(CATALOG, "dell");
    expect(kept.map((o) => o.value)).toEqual(["generic", "dell"]);
    expect(kept[1].description).toBe("Replaced by generic (generic-network)");
  });

  it("is what a new nodepool starts with, each config once", () => {
    expect(defaultConfigs(CATALOG)).toEqual([{ name: "nm-conf", hardware: "generic" }, { name: "worker-ntp-configuration" }]);
  });
});
