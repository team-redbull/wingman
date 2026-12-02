import { describe, expect, it } from "vitest";
import { describeChoice, fleetChoices, serversUnread, typedChoice } from "@/lib/fleet-node-types";
import type { FleetNodeType, NodeTypeServers, ServerSupply } from "@/types";

const MCE = "ocp4-prod-mce-site1-a";
const LEGACY = "hp-gen11-site1-64c";

function servers(nodeType: string, site: string, total: number, ready: number, needsFix = 0): NodeTypeServers {
  return { node_type: nodeType, site, total, ready, needs_fix: needsFix, zones: [], any_zone: { ready, needs_fix: needsFix } };
}

function supply(...types: NodeTypeServers[]): ServerSupply {
  return { site: null, read: true, detail: null, zones_known: false, node_types: types };
}

const FLEET: FleetNodeType[] = [
  { name: "r760-mtl", mces: [MCE], confirmed: true },
  { name: LEGACY, mces: [MCE], confirmed: true },
  { name: "c200-kv32", mces: [MCE, "ocp4-prod-mce-site2-a"], confirmed: false },
];

const READ = { fleet: true, servers: true };

describe("the fleet's node types", () => {
  it("are the MCEs' and server-scan's, by name, each once with its sites", () => {
    const found = fleetChoices(FLEET, supply(servers("c200-mtl", "site1", 7, 7), servers("r760-mtl", "site1", 20, 7), servers("r760-mtl", "site2", 3, 1)));
    expect(found.map((c) => c.name)).toEqual(["c200-kv32", "c200-mtl", LEGACY, "r760-mtl"]);
    expect(found.find((c) => c.name === "c200-mtl")).toEqual({ name: "c200-mtl", mces: [], confirmed: false, sites: [servers("c200-mtl", "site1", 7, 7)] });
    expect(found.find((c) => c.name === "r760-mtl")?.sites.map((s) => s.site)).toEqual(["site1", "site2"]);
  });

  it("are the MCEs' alone while server-scan is not read, and none before either read", () => {
    const off: ServerSupply = { site: null, read: false, detail: "server-scan is not configured (SERVER_SCAN_URL is empty).", zones_known: false, node_types: [] };
    expect(fleetChoices(FLEET, off).map((c) => c.sites)).toEqual([[], [], []]);
    expect(fleetChoices(undefined, undefined)).toEqual([]);
  });
});

describe("a node type in the convention's words", () => {
  const [kv, mtl, legacy, r760] = fleetChoices(FLEET, supply(servers("c200-mtl", "site1", 7, 7), servers("r760-mtl", "site1", 20, 7, 2)));

  it("says its size, each site's servers and what herzi could install, and its MCEs", () => {
    expect(describeChoice(r760, READ)).toBe(`bare metal · site1: 20 servers, 7 to install, 2 need a fix · on ${MCE}`);
    expect(describeChoice(mtl, READ)).toBe("bare metal · site1: 7 servers, 7 to install · on no MCE yet");
    expect(describeChoice(kv, READ)).toBe("VM · 32 vCPU · no server in server-scan yet · on 2 MCEs · from the day1 repo");
  });

  it("says an old name is one InfraEnv, and never counts servers server-scan's names cannot carry", () => {
    expect(describeChoice(legacy, READ)).toBe(`one InfraEnv, off the naming convention · on ${MCE}`);
  });

  it("never says no server when server-scan was not read, nor no MCE when the fleet was not", () => {
    expect(describeChoice(kv, { fleet: true, servers: false })).toBe("VM · 32 vCPU · on 2 MCEs · from the day1 repo");
    expect(describeChoice(mtl, { fleet: false, servers: true })).toBe("bare metal · site1: 7 servers, 7 to install");
  });

  it("sums three sites or more", () => {
    const [many] = fleetChoices([], supply(servers("g12-mtl", "site1", 4, 1), servers("g12-mtl", "site2", 5, 2, 1), servers("g12-mtl", "site3", 1, 0)));
    expect(describeChoice(many, READ)).toBe("bare metal · 3 sites: 10 servers, 3 to install, 1 needs a fix · on no MCE yet");
  });
});

describe("a typed node type", () => {
  it("is taken when it follows the convention's grammar", () => {
    expect(typedChoice("c220-kv4")).toEqual({ allowed: true, description: "Not in the fleet yet: VM · 4 vCPU, a NodePool per zone of the chosen MCE" });
    expect(typedChoice("c200n-mtl")?.allowed).toBe(true);
  });

  it("is refused as an InfraEnv's name, or off the convention, and says why", () => {
    expect(typedChoice("c220-kv4-az1")).toEqual({ allowed: false, description: "An InfraEnv, node type c220-kv4 in az1: preset c220-kv4" });
    expect(typedChoice(LEGACY)?.allowed).toBe(false);
    expect(typedChoice("c200-kv0")?.description).toMatch(/^Off the naming convention <flavor>-<mtl\|kv<cpu>>/);
    expect(typedChoice("")).toBeNull();
  });
});

describe("server-scan not read", () => {
  it("is said once, with day1's reason, and nothing when it was read or not answered yet", () => {
    const off: ServerSupply = { site: null, read: false, detail: "server-scan could not be read: down (fake)", zones_known: false, node_types: [] };
    expect(serversUnread(off, false)).toBe("server-scan's servers are not counted: server-scan could not be read: down (fake)");
    expect(serversUnread(supply(), false)).toBeNull();
    expect(serversUnread(undefined, false)).toBeNull();
    expect(serversUnread(undefined, true)).toMatch(/could not be read/);
  });
});
