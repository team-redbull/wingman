import { describe, expect, it } from "vitest";
import type { NodeCandidate } from "@/types";
import { diskProblem, nodeRequest, serverNote, shownServers } from "./add-node";

const server = (name: string, overrides: Partial<NodeCandidate> = {}): NodeCandidate => ({
  name, vendor: "dell", model: "PowerEdge R650", health: "HEALTHY", reachable: true, site: "site1", reason: null, ...overrides,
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
    expect(shownServers(SERVERS, "cisco")).toEqual([]);
  });
});

describe("the request", () => {
  it("is ready once a server is picked and the disk has a form the installer takes", () => {
    expect(nodeRequest(null, "/dev/sda", "802.3ad")).toBeNull();
    expect(nodeRequest("s1", "", "802.3ad")).toBeNull();
    expect(nodeRequest("s1", " /dev/sda ", "802.3ad")).toEqual({ server_name: "s1", root_device: "/dev/sda" });
  });

  it("names the bond mode only when it is not the default", () => {
    expect(nodeRequest("s1", "/dev/sda", "active-backup")).toEqual({ server_name: "s1", root_device: "/dev/sda", bond_mode: "active-backup" });
  });
});
