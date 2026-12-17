import { describe, expect, it } from "vitest";
import type { NodeType, NodeTypeServers, ServerSupply } from "@/types";
import { stepped } from "./scale/model";
import { clusterZeroProblem, setZoneReplicas, zoneProblems } from "./zone-form";
import { clusterNeeds, supplyFor, supplyLine, zoneStatuses, type ZoneNeeds } from "./zone-supply";

const zones = (spares: (number | null)[]) =>
  spares.map((s, i) => ({ zone: `az${i + 1}`, infra_env: `r760-mtl-az${i + 1}`, confirmed: true, spares: s }));
const r760 = (spares: (number | null)[] = [0, 0, 0]): NodeType => ({ name: "r760-mtl", zones: zones(spares), source: "hub" });
const G12: NodeType = { name: "g12-mtl", zones: [{ zone: "az1", infra_env: "g12-mtl-az1", confirmed: true, spares: 1 }], source: "hub" };

/** `ready` servers of r760-mtl at site1, all in az1 unless `extra` says otherwise. */
const servers = (ready: number, extra: Partial<NodeTypeServers> = {}): NodeTypeServers => ({
  node_type: "r760-mtl", site: "site1", total: ready, ready, needs_fix: 0, zones: [{ zone: "az1", ready, needs_fix: 0 }], no_zone: { ready: 0, needs_fix: 0 }, ...extra,
});
const read = (...types: NodeTypeServers[]): ServerSupply => ({ site: "site1", read: true, detail: null, node_types: types });
const NOT_READ: ServerSupply = { site: "site1", read: false, detail: "server-scan is not configured (SERVER_SCAN_URL is empty).", node_types: [] };
const needs = (...counts: number[]): ZoneNeeds => new Map(counts.map((n, i) => [`az${i + 1}`, n]));
const fills = (type: NodeType, need: ZoneNeeds) => zoneStatuses(type, need).map((s) => s.fill);

describe("a zone's available servers and dot", () => {
  it("is green when the zone's available servers (its InfraEnv's free Agents) cover its nodes, red when they do not", () => {
    expect(fills(r760([2, 0, 1]), needs(2, 1, 2))).toEqual(["covered", "short", "short"]);
    const [first, second] = zoneStatuses(r760([2, 0, 1]), needs(2, 1, 1));
    expect(first.reason).toBe("az1 needs 2: 2 available servers in r760-mtl-az1, enough.");
    expect(second.reason).toBe("az2 needs 1: 0 available servers in r760-mtl-az2, 1 missing.");
  });

  it("never counts server-scan's servers in a zone: they are the footer's", () => {
    expect(fills(r760([0, 0, 0]), needs(1, 1, 1))).toEqual(["short", "short", "short"]);
    expect(supplyLine(supplyFor(r760(), read(servers(9))))).toBe("server-scan: 9 r760-mtl servers at site1 (9 in az1), for herzi to install");
  });

  it("is green for a zone with no node asked, and counts every nodepool of the node type", () => {
    expect(fills(r760([0, 1, 0]), needs(0, 2, 0))).toEqual(["covered", "short", "covered"]);
    const form = {
      nodepools: [
        { node_type: "r760-mtl", replicas: 1 },
        setZoneReplicas({ node_type: "r760-mtl", replicas: 1, name_suffix: "gpu" }, "r760-mtl-az2", 3),
        { node_type: "g12-mtl", infra_env: "g12-mtl-az1", replicas: 2 },
      ],
    };
    const found = clusterNeeds(form, [G12, r760()]);
    expect([...(found.get("r760-mtl") ?? [])]).toEqual([["az1", 2], ["az2", 4], ["az3", 2]]);
    expect([...(found.get("g12-mtl") ?? [])]).toEqual([["az1", 2]]);
  });

  it("is grey while the zone's available servers were not read", () => {
    expect(fills(r760([1, null, 0]), needs(1, 1, 0))).toEqual(["covered", "unknown", "covered"]);
    const [, notRead] = zoneStatuses(r760([1, null, 0]), needs(1, 1, 0));
    expect(notRead.reason).toBe("az2 needs 1: the available servers in r760-mtl-az2 were not read.");
  });

  it("of a split InfraEnv is its zone's free Agents too", () => {
    const split: NodeType = { ...r760([2, 0]), name: "hp-gen11-site1-64c", zone_label: true };
    expect(fills(split, needs(1, 1))).toEqual(["covered", "short"]);
  });
});

describe("the footer's server-scan words", () => {
  it("say what herzi could install in each zone, and those server-scan has no zone for apart: no zoned InfraEnv draws them", () => {
    const zoned = servers(5, { needs_fix: 2, zones: [{ zone: "az1", ready: 3, needs_fix: 2 }, { zone: "az2", ready: 2, needs_fix: 0 }] });
    expect(supplyLine(supplyFor(r760(), read(zoned)))).toBe(
      "server-scan: 5 r760-mtl servers at site1 (3 in az1, 2 in az2), for herzi to install; 2 more need a fix"
    );
    const some = servers(5, { zones: [{ zone: "az1", ready: 3, needs_fix: 0 }], no_zone: { ready: 1, needs_fix: 1 } });
    expect(supplyLine(supplyFor(r760(), read(some)))).toBe(
      "server-scan: 3 r760-mtl servers at site1 (3 in az1), for herzi to install; 2 have no zone in server-scan, so no zoned InfraEnv draws them"
    );
    const none = servers(7, { zones: [], no_zone: { ready: 7, needs_fix: 0 } });
    expect(supplyLine(supplyFor(r760(), read(none)))).toBe(
      "server-scan: no r760-mtl server in a zone at site1; 7 have no zone in server-scan, so no zoned InfraEnv draws them"
    );
    expect(supplyLine(supplyFor(r760(), read()))).toBe("server-scan: no r760-mtl server to install at site1");
  });

  it("say why server-scan is unknown, never zero", () => {
    expect(supplyLine(supplyFor(r760(), NOT_READ))).toBe("server-scan: server-scan is not configured (SERVER_SCAN_URL is empty).");
  });
});

describe("a zone's stepper", () => {
  it("never goes below 0; a nodepool may be at 0 everywhere, the cluster needs a node (ADR-0075)", () => {
    expect(stepped(0, -1)).toBe(0);
    expect(stepped(Number.NaN, 1)).toBe(1);
    const empty = { nodepools: [{ node_type: "r760-mtl", replicas: 0 }] };
    expect(zoneProblems(empty, [r760()])).toEqual({});
    expect(clusterZeroProblem(empty, [r760()])).toBe("Every nodepool is at 0 nodes: the cluster needs one node at least");
  });
});
