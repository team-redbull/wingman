import { describe, expect, it } from "vitest";
import type { NodeCandidate } from "@/types";
import {
  addLabel, diskProblem, namedChoice, nodesRequest, pickChoice, readyIn, serverNote, serverPools, shownServers, wipedNote,
} from "./add-node";

const server = (name: string, overrides: Partial<NodeCandidate> = {}): NodeCandidate => ({
  name, vendor: "dell", model: "PowerEdge R650", health: "HEALTHY", reachable: true, site: "site1",
  server_type: name.split("-")[1], zone: null, reason: null, ...overrides,
});
const SERVERS = [
  server("ocp-r650-mtl-site1-dlfake0812", { reason: "locked by add-server-to-mce" }),
  server("ocp-r650-mtl-site1-dlfake0813"),
  server("ocp-r760-mtl-site1-dlfake0701", { model: "PowerEdge R760" }),
  server("ocp-r650-mtl-site1-dlfake0811"),
];
const names = (servers: NodeCandidate[]) => servers.map((s) => s.name.slice(-4));

describe("the install disk (ADR-0082)", () => {
  it.each(["/dev/sda", "/dev/nvme0n1", " /dev/sdb ", "/dev/disk/by-path/pci-0000:00:17.0-ata-1", "/dev/disk/by-path/pci-0000:5e:00.0-scsi-0:2:0:0"])(
    "takes %s", (disk) => expect(diskProblem(disk)).toBeNull()
  );

  it.each([
    "", "sda", "/dev/", "/dev/disk", "/dev/disk/by-id/wwn-0x5000", "/dev/disk/by-path/", "/dev/mapper/root", "pci-0000:00:17.0-ata-1",
    "/dev/sda /dev/sdb", "/dev/../etc", "ID_PATH=pci-0000:00:17.0-ata-1",
  ])("refuses %j, with the forms the installer takes", (disk) => {
    expect(diskProblem(disk)).toBe("The installer takes only /dev/<name> or /dev/disk/by-path/<ID_PATH>.");
  });
});

describe("the servers to pick from", () => {
  it("lists those offered first, then the others, each by name", () => {
    expect(names(shownServers(SERVERS, ""))).toEqual(["0811", "0813", "0701", "0812"]);
  });

  it("puts one whose name gives no site after the others, and says to check where it is", () => {
    const unknown = server("bay-12-0001", { site: null });
    expect(names(shownServers([unknown, ...SERVERS], ""))).toEqual(["0811", "0813", "0701", "0001", "0812"]);
    expect(serverNote(unknown, "site1")).toBe("Its name gives no site: check that it is at site1.");
    expect(serverNote(server("bay-12-0002", { site: null, reason: "in maintenance" }), "site1")).toBe("in maintenance");
    expect(serverNote(SERVERS[1], "site1")).toBeNull();
  });

  it("finds every word, in any order or case, in the name or the hardware", () => {
    expect(names(shownServers(SERVERS, "0811 R650"))).toEqual(["0811"]);
    expect(names(shownServers(SERVERS, "poweredge r760"))).toEqual(["0701"]);
    expect(names(shownServers([...SERVERS, server("bay-12-0002", { zone: "az2" })], "az2"))).toEqual(["0002"]);
    expect(shownServers(SERVERS, "cisco")).toEqual([]);
  });
});

describe("what the pool can pick from", () => {
  const FREE = [
    server("ocp-r760-mtl-site1-1", { zone: "az10" }),
    server("ocp-r760-mtl-site1-2", { zone: "az2" }),
    server("ocp-r760-mtl-site1-3", { zone: "az2" }),
    server("ocp-r760-mtl-site1-4"),
    server("ocp-r760-mtl-site1-5", { zone: "az2", reason: "in maintenance" }),
    server("ocp-r650-mtl-site1-1", { zone: "az2" }),
    server("bay-12-0001", { server_type: null, zone: "az2" }),
  ];
  const [r650, r760] = serverPools(FREE);

  it("is the types of the servers offered, each with its zones in order", () => {
    expect(serverPools(FREE)).toHaveLength(2);
    expect(r650).toEqual({ type: "r650", ready: 1, zones: [{ zone: "az2", ready: 1 }], noZone: 0 });
    expect(r760).toEqual({ type: "r760", ready: 4, zones: [{ zone: "az2", ready: 2 }, { zone: "az10", ready: 1 }], noZone: 1 });
    expect(serverPools([])).toEqual([]);
  });

  it("counts one with no zone only when any zone will do", () => {
    expect([readyIn(r760, null), readyIn(r760, "az2"), readyIn(r760, "az9")]).toEqual([4, 2, 0]);
  });

  it("is a choice up to what is ready", () => {
    expect(pickChoice(r760, "az2", 2)).toEqual({ server_type: "r760", zone: "az2", count: 2 });
    expect(pickChoice(r760, null, 4)).toEqual({ server_type: "r760", count: 4 });
    for (const count of [0, 3, 1.5, Number.NaN]) expect(pickChoice(r760, "az2", count)).toBeNull();
    expect(pickChoice(null, null, 1)).toBeNull();
    expect(pickChoice({ type: "r760", ready: 40, zones: [], noZone: 40 }, null, 21)).toBeNull();
  });
});

describe("the request", () => {
  it("is ready once the servers are chosen and the disk has a form the installer takes", () => {
    expect(namedChoice([])).toBeNull();
    expect(namedChoice(Array.from({ length: 21 }, (_, n) => `s${n}`))).toBeNull();
    expect(nodesRequest(null, "/dev/sda", "802.3ad")).toBeNull();
    expect(nodesRequest(namedChoice(["s1"]), "", "802.3ad")).toBeNull();
    expect(nodesRequest(namedChoice(["s1", "s2"]), " /dev/sda ", "802.3ad")).toEqual({ server_names: ["s1", "s2"], root_device: "/dev/sda" });
  });

  it("names the bond mode only when it is not the default", () => {
    const pick = { server_type: "r760", zone: "az1", count: 2 };
    expect(nodesRequest(pick, "/dev/sda", "active-backup")).toEqual({ ...pick, root_device: "/dev/sda", bond_mode: "active-backup" });
  });

  it("reads as what it adds, and warns that one path is wiped on every server", () => {
    expect(addLabel(null)).toBe("Add nodes");
    expect(addLabel({ server_names: ["s1"] })).toBe("Add s1");
    expect(addLabel({ server_names: ["s1", "s2"] })).toBe("Add 2 servers");
    expect(addLabel({ server_type: "r760", count: 1 })).toBe("Add 1 server");
    expect(wipedNote(1)).toBe("Everything on this disk is wiped.");
    expect(wipedNote(3)).toBe("Everything on this disk is wiped, on each of the 3 servers: all must have it at this path.");
  });
});
