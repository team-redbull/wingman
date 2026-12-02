import { describe, expect, it } from "vitest";
import type { NodeType } from "@/types";
import { entryZone, logicalPools } from "./logical-pools";
import { describeNodeType, infraEnvsOf, zoneOf } from "./node-types";
import { formNameProblems } from "./nodepool-names";
import { placementNeeds } from "./placement";
import {
  chooseNodeType,
  setZoneReplicas,
  spreadType,
  zoneBase,
  zonedRequest,
  zoneInfraEnvs,
  zoneProblems,
  zoneValue,
} from "./zone-form";

/** An InfraEnv per hardware type, split by its Agents' zone labels (ADR-0073). */
const HP: NodeType = {
  name: "hp-gen11-site1-64c",
  zones: [
    { zone: "az1", infra_env: "hp-gen11-site1-64c", confirmed: true, agents: { total: 3, free: 2, bound: 1 } },
    { zone: "az2", infra_env: "hp-gen11-site1-64c", confirmed: true, agents: { total: 2, free: 1, bound: 1 } },
    { zone: "az3", infra_env: "hp-gen11-site1-64c", confirmed: true, agents: { total: 1, free: 1, bound: 0 } },
  ],
  source: "hub",
  zone_label: true,
  unzoned_agents: 1,
};
const ONE_ZONE: NodeType = { ...HP, name: "dell-r660", zones: [{ ...HP.zones[0], infra_env: "dell-r660" }] };
const OFF: NodeType = { name: "hp-gen11-site1-64c", zones: [{ zone: null, infra_env: "hp-gen11-site1-64c", confirmed: true }], source: "hub" };
const R760: NodeType = {
  name: "r760-mtl",
  zones: ["az1", "az2"].map((zone) => ({ zone, infra_env: `r760-mtl-${zone}`, confirmed: true })),
  source: "hub",
};
const TYPES = [HP, ONE_ZONE, R760];
const free = { fixed: () => false, locked: () => false };

describe("a node type split by its Agents' zone labels", () => {
  it("keys and names each zone <InfraEnv>-<zone>, and is spread even in one zone", () => {
    expect(HP.zones.map((z) => zoneBase(HP, z))).toEqual(["hp-gen11-site1-64c-az1", "hp-gen11-site1-64c-az2", "hp-gen11-site1-64c-az3"]);
    expect(zoneBase(R760, R760.zones[0])).toBe("r760-mtl-az1");
    expect(spreadType({ node_type: "dell-r660" }, TYPES)).toBe(ONE_ZONE);
    expect(chooseNodeType({ replicas: 1 }, "dell-r660", TYPES)).toEqual({ replicas: 1, node_type: "dell-r660", infra_env: "" });
    expect(zoneInfraEnvs({ node_type: "hp-gen11-site1-64c" }, TYPES)).toEqual(HP.zones.map((z) => zoneBase(HP, z)));
  });

  it("sends each zone's InfraEnv, zone and replicas; placement needs the InfraEnv per zone", () => {
    const pool = setZoneReplicas({ node_type: HP.name, infra_env: "", replicas: 2, name_suffix: "gpu" }, "hp-gen11-site1-64c-az2", 0);
    expect(zoneValue(pool, "hp-gen11-site1-64c-az2", false)).toBe(0);
    const sent = zonedRequest({ nodepools: [pool] }, TYPES, free);
    expect(sent.nodepools).toEqual([
      {
        name_suffix: "gpu",
        node_type: HP.name,
        zones: [
          { infra_env: HP.name, zone: "az1", replicas: 2 },
          { infra_env: HP.name, zone: "az2", replicas: 0 },
          { infra_env: HP.name, zone: "az3", replicas: 2 },
        ],
      },
    ]);
    expect(placementNeeds(sent.nodepools)).toEqual([`${HP.name}:2`, `${HP.name}:2`]);
  });

  it("names a clash with another nodepool's suffix, and a zone label that is not each zone's own", () => {
    const pools = [{ node_type: HP.name }, { infra_env: HP.name, name_suffix: "az1" }];
    expect(formNameProblems(pools, (p) => zoneInfraEnvs(p, TYPES))).toEqual({
      1: "Nodepool 1 is named hp-gen11-site1-64c-az1 already: give one of them another suffix",
    });
    const labelled = { node_type: HP.name, replicas: 1, node_labels: { "topology.kubernetes.io/zone": "az1" } };
    expect(zoneProblems({ nodepools: [labelled] }, TYPES, () => false)[0]).toMatch(/Wingman sets each zone's own \(az1, az2, az3\)/);
  });

  it("is said as such, and its InfraEnv is in no one zone", () => {
    expect(describeNodeType(HP)).toBe("zones by Agent label · az1 · az2 · az3");
    expect(describeNodeType(OFF)).toBeUndefined();
    expect(zoneOf(HP.name, TYPES)).toBeNull();
    expect(infraEnvsOf(TYPES)).toEqual([HP.name, "dell-r660", "r760-mtl-az1", "r760-mtl-az2"]);
  });
});

describe("a split file read back", () => {
  const entry = (name: string, zone: string | null, by: "selector" | "label" = "selector") => ({
    name,
    infraEnv: HP.name,
    zone: by === "selector" ? entryZone(zone ? { "topology.kubernetes.io/zone": zone } : null, null) : entryZone(null, zone ? { "topology.kubernetes.io/zone": zone } : null),
  });

  it("is one logical nodepool per suffix after the zone, never with a NodePool without a zone", () => {
    const entries = [
      entry(`${HP.name}-az1`, "az1"),
      entry(`${HP.name}-az2`, "az2", "label"),
      entry(`${HP.name}-az1-gpu`, "az1"),
      entry(`${HP.name}-az3`, "az3"),
      entry(HP.name, null),
      entry(`${HP.name}-az2-gpu`, "az2"),
    ];
    const groups = logicalPools(entries, (e) => e);
    expect(groups.map((g) => [g.nodeType, g.suffix, g.members.map((m) => [m.index, m.zone])])).toEqual([
      [HP.name, "", [[0, "az1"], [1, "az2"], [3, "az3"]]],
      [HP.name, "gpu", [[2, "az1"], [5, "az2"]]],
      [HP.name, "", [[4, null]]],
    ]);
  });
});
