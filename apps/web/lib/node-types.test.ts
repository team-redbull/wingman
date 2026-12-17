import { describe, expect, it } from "vitest";
import type { NodeType } from "@/types";
import {
  describeFleetNodeType, describeNodeType, infraEnvName, infraEnvsOf, isNodeTypeName, isUnzoned, nodeTypeFor, nodeTypeOf, parseInfraEnvName, placedLabel, sizeLabel, splitInfraEnv, kubevirtZoneProblem, zoneLabel, zoneOf,
} from "./node-types";

const LEGACY = "dell-r660-site1-128c-1024gb-5tb";
const R760: NodeType = {
  name: "r760-mtl",
  zones: [
    { zone: "az1", infra_env: "r760-mtl-az1", confirmed: true },
    { zone: "az2", infra_env: "r760-mtl-az2", confirmed: true },
  ],
  source: "hub",
};
const OLD: NodeType = { name: LEGACY, zones: [{ zone: "az3", infra_env: LEGACY, confirmed: true }], source: "hub" };

describe("an InfraEnv's name", () => {
  it("is read as flavor, size and zone under the platform's convention", () => {
    expect(parseInfraEnvName("c200-mtl-az1")).toEqual({ flavor: "c200", size: "mtl", zone: "az1" });
    expect(parseInfraEnvName("c200-kv32-az2")).toEqual({ flavor: "c200", size: "kv32", zone: "az2" });
  });

  it("may leave out the zone: an unzoned InfraEnv (workflows 037e7a8) names its node type and no zone", () => {
    expect(parseInfraEnvName("c300-mtl")).toEqual({ flavor: "c300", size: "mtl", zone: null });
    expect(parseInfraEnvName("c300-kv32")).toEqual({ flavor: "c300", size: "kv32", zone: null });
    expect(splitInfraEnv("c300-mtl")).toEqual({ nodeType: "c300-mtl", zone: null });
    expect(isUnzoned("c300-mtl")).toBe(true);
    for (const name of ["c300-mtl-az1", LEGACY]) expect(isUnzoned(name)).toBe(false);
    expect(placedLabel("c300-mtl")).toBe("c300-mtl");
  });

  it("of KubeVirt, unzoned, is create-vm's refusal: no VM can be made for it", () => {
    expect(kubevirtZoneProblem("c300-kv32")).toBe("InfraEnv c300-kv32 has no zone: a VM is made on one of its zone's KV clusters, so a KubeVirt InfraEnv must be `<flavor>-kv<cpu>-<zone>` (`c200-kv32-az1`)");
    for (const name of ["c300-mtl", "c300-kv32-az1", LEGACY]) expect(kubevirtZoneProblem(name)).toBeNull();
  });

  it("off the convention is not guessed: the workflows' grammar exactly", () => {
    const off = [LEGACY, "hp-gen12-site1-64c-512gb", "c200-kv-az1", "c200-gpu-az1", "C200-MTL-AZ1", "c200-mtl-", "760-mtl-az1", "c200-kv0-az1", "c200-kv032-az1", "c200-mtl-zone1", "c200-mtl-az0", "c200-mtl-az01"];
    for (const name of off) expect(parseInfraEnvName(name)).toBeNull();
    expect(splitInfraEnv("c200-mtl-zone-a")).toEqual({ nodeType: "c200-mtl-zone-a", zone: null });
  });

  it("keeps a flavor's variant letter: another node type", () => {
    expect(parseInfraEnvName("c200n-mtl-az12")).toEqual({ flavor: "c200n", size: "mtl", zone: "az12" });
    expect(nodeTypeOf("c200d-kv16-az2")).toBe("c200d-kv16");
  });
});

describe("a node type", () => {
  it("is an InfraEnv's name without its zone, or the whole name off the convention", () => {
    expect(splitInfraEnv("r760-mtl-az1")).toEqual({ nodeType: "r760-mtl", zone: "az1" });
    expect(nodeTypeOf("c200-kv32-az2")).toBe("c200-kv32");
    expect(splitInfraEnv(LEGACY)).toEqual({ nodeType: LEGACY, zone: null });
  });

  it("names an InfraEnv in a customer's words", () => {
    expect(placedLabel("r760-mtl-az1")).toBe("r760-mtl · az1");
    expect(placedLabel(LEGACY)).toBe(LEGACY);
    expect(placedLabel(LEGACY, "az3")).toBe(`${LEGACY} · az3`);
    expect(zoneLabel(null)).toBe("one zone");
    expect(zoneLabel(null, LEGACY)).toBe("one zone");
    expect(zoneLabel(null, "c300-mtl")).toBe("no zone");
  });

  it("is found for an InfraEnv by the hub's zones first, then by name", () => {
    expect(nodeTypeFor("r760-mtl-az2", [OLD, R760])).toBe(R760);
    expect(nodeTypeFor(LEGACY, [OLD, R760])).toBe(OLD);
    expect(nodeTypeFor("r760-mtl-az9", [R760])).toBe(R760);
    expect(nodeTypeFor("g12-mtl-az1", [R760])).toBeNull();
    expect(nodeTypeFor("r760-mtl-az1", null)).toBeNull();
  });

  it("says what the convention means: bare metal or a VM's vCPUs, and the zones", () => {
    expect(sizeLabel("mtl")).toBe("bare metal");
    expect(sizeLabel("kv32")).toBe("VM · 32 vCPU");
    expect(describeNodeType(R760)).toBe("bare metal · az1 · az2");
    expect(describeNodeType({ name: "c200-kv32", zones: [{ zone: "az1", infra_env: "c200-kv32-az1", confirmed: true }], source: "hub" })).toBe("VM · 32 vCPU · az1");
    expect(describeNodeType(OLD)).toBe("az3");
    expect(describeNodeType({ name: LEGACY, zones: [{ zone: null, infra_env: LEGACY, confirmed: true }], source: "hub" })).toBeUndefined();
    const withUnzoned: NodeType = { ...R760, name: "c300-mtl", zones: [{ zone: null, infra_env: "c300-mtl", confirmed: true }, { zone: "az1", infra_env: "c300-mtl-az1", confirmed: true }] };
    expect(describeNodeType(withUnzoned)).toBe("bare metal · no zone · az1");
  });

  it("gives a zone from the hub when it lists the InfraEnv, else from the name", () => {
    expect(zoneOf(LEGACY, [OLD])).toBe("az3");
    expect(zoneOf(LEGACY)).toBeNull();
    expect(zoneOf("r760-mtl-az4", [R760])).toBe("az4");
    expect(infraEnvsOf([OLD, R760])).toEqual([LEGACY, "r760-mtl-az1", "r760-mtl-az2"]);
  });
});

describe("a node type's own name (ADR-0072's 2026-12-02 amendment)", () => {
  it("follows the convention's grammar without the zone", () => {
    for (const name of ["c200-mtl", "c200-kv2", "c200n-kv32"]) expect(isNodeTypeName(name)).toBe(true);
    for (const name of ["c200-mtl-az1", LEGACY, "c200-kv0", "C200-mtl", "c200"]) expect(isNodeTypeName(name)).toBe(false);
    expect(infraEnvName("c200-kv2", "az3")).toBe("c200-kv2-az3");
  });

  it("is said for the flavor editor: what it is, where, and whether an MCE was read", () => {
    expect(describeFleetNodeType({ name: "c200-kv2", mces: ["ocp4-prod-mce-site1-a"], confirmed: true })).toBe("VM · 2 vCPU · ocp4-prod-mce-site1-a");
    expect(describeFleetNodeType({ name: "c200-mtl", mces: ["a", "b"], confirmed: false })).toBe("bare metal · 2 MCEs · from the day1 repo");
    expect(describeFleetNodeType({ name: LEGACY, mces: ["a"], confirmed: false })).toBe("one InfraEnv, off the naming convention · a · from the day1 repo");
  });
});
