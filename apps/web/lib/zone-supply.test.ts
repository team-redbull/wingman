import { describe, expect, it } from "vitest";
import type { NodeType, NodeTypeServers, ServerSupply } from "@/types";
import { stepped } from "./scale-model";
import { setZoneReplicas, zoneProblems } from "./zone-form";
import { clusterNeeds, supplyFor, supplyLine, zoneStatuses, type ZoneNeeds } from "./zone-supply";

const zones = (spares: (number | null)[]) =>
  spares.map((s, i) => ({ zone: `az${i + 1}`, infra_env: `r760-mtl-az${i + 1}`, confirmed: true, spares: s }));
const r760 = (spares: (number | null)[] = [0, 0, 0]): NodeType => ({ name: "r760-mtl", zones: zones(spares), source: "hub" });
const G12: NodeType = { name: "g12-mtl", zones: [{ zone: "az1", infra_env: "g12-mtl-az1", confirmed: true, spares: 1 }], source: "hub" };

const servers = (ready: number, extra: Partial<NodeTypeServers> = {}): NodeTypeServers => ({
  node_type: "r760-mtl", site: "site1", total: ready, ready, needs_fix: 0, zones: [], any_zone: { ready, needs_fix: 0 }, ...extra,
});
const read = (...types: NodeTypeServers[]): ServerSupply => ({ site: "site1", read: true, detail: null, zones_known: false, node_types: types });
const NOT_READ: ServerSupply = { site: "site1", read: false, detail: "server-scan is not configured (SERVER_SCAN_URL is empty).", zones_known: false, node_types: [] };
const needs = (...counts: number[]): ZoneNeeds => new Map(counts.map((n, i) => [`az${i + 1}`, n]));
const fills = (type: NodeType, need: ZoneNeeds, supply: ServerSupply | null | undefined) =>
  zoneStatuses(type, need, supplyFor(type, supply)).map((s) => s.fill);

describe("a zone's dot", () => {
  it("is green in every zone while server-scan, with no zones yet, has servers for the cluster's nodes at the site", () => {
    expect(fills(r760(), needs(2, 1, 1), read(servers(4)))).toEqual(["covered", "covered", "covered"]);
    const [first] = zoneStatuses(r760(), needs(2, 1, 1), supplyFor(r760(), read(servers(7))));
    expect(first.reason).toBe("server-scan has 7 r760-mtl servers at site1, any zone, for the cluster's 4 nodes: herzi installs them.");
  });

  it("is amber where only the zone's spares would cover it, red where not even they would", () => {
    expect(fills(r760([2, 0, 1]), needs(2, 1, 1), read(servers(3)))).toEqual(["spares", "short", "spares"]);
    const [, second] = zoneStatuses(r760([2, 0, 1]), needs(2, 1, 1), supplyFor(r760(), read(servers(3))));
    expect(second.reason).toBe("server-scan has 3 r760-mtl servers at site1, any zone, short of the cluster's 4; az2 has 0 spares (free Agents kept for repairs) for its 1.");
  });

  it("counts a zone's own servers first, then any zone's for every shortfall together, once server-scan records zones", () => {
    const zoned = servers(4, { zones: [{ zone: "az1", ready: 2, needs_fix: 0 }, { zone: "az2", ready: 1, needs_fix: 0 }], any_zone: { ready: 1, needs_fix: 0 } });
    expect(fills(r760(), needs(2, 1, 1), read(zoned))).toEqual(["covered", "covered", "covered"]);
    expect(fills(r760(), needs(3, 1, 1), read(zoned)), "two short, one any-zone server").toEqual(["short", "covered", "short"]);
  });

  it("is green for a zone with no node asked, and counts every nodepool of the node type", () => {
    expect(fills(r760(), needs(0, 2, 0), read(servers(1)))).toEqual(["covered", "short", "covered"]);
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

  it("is amber on the spares alone, else grey, while server-scan is unknown", () => {
    expect(fills(r760([1, null, 0]), needs(1, 1, 1), NOT_READ)).toEqual(["spares", "unknown", "unknown"]);
    const off: NodeType = { name: "hp-gen12-site1-64c", zones: [{ zone: null, infra_env: "hp-gen12-site1-64c", confirmed: true, spares: 0 }], source: "hub" };
    const [legacy] = zoneStatuses(off, new Map([[null, 1]]), supplyFor(off, read(servers(9))));
    expect(legacy.fill).toBe("unknown");
    expect(legacy.reason).toMatch(/carry only node types of the naming convention/);
  });

  it("of a split InfraEnv is its free Agents alone: herzi orders it no server", () => {
    const split: NodeType = { ...r760([2, 0]), name: "hp-gen11-site1-64c", zone_label: true };
    expect(fills(split, needs(1, 1), read())).toEqual(["spares", "short"]);
  });
});

describe("the footer's server-scan words", () => {
  it("say what herzi could install at the site, any zone until server-scan records zones", () => {
    expect(supplyLine(supplyFor(r760(), read(servers(7, { needs_fix: 2 }))))).toBe(
      "server-scan: 7 r760-mtl servers at site1, any zone, for herzi to install; 2 more need a fix"
    );
    const zoned = servers(5, { zones: [{ zone: "az1", ready: 3, needs_fix: 0 }], any_zone: { ready: 2, needs_fix: 0 } });
    expect(supplyLine(supplyFor(r760(), read(zoned)))).toBe("server-scan: 5 r760-mtl servers at site1 (3 in az1, 2 any zone), for herzi to install");
    expect(supplyLine(supplyFor(r760(), read()))).toBe("server-scan: no r760-mtl server to install at site1");
  });

  it("say why server-scan is unknown, never zero", () => {
    expect(supplyLine(supplyFor(r760(), NOT_READ))).toBe("server-scan: server-scan is not configured (SERVER_SCAN_URL is empty).");
  });
});

describe("a zone's stepper", () => {
  it("never goes below 0, and the nodepool needs a node in one zone at least", () => {
    expect(stepped(0, -1)).toBe(0);
    expect(stepped(Number.NaN, 1)).toBe(1);
    const empty = { nodepools: [{ node_type: "r760-mtl", replicas: 0 }] };
    expect(zoneProblems(empty, [r760()])).toEqual({ 0: "Every zone has 0 replicas: give one at least a replica" });
  });
});
