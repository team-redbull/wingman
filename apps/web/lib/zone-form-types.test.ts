import { describe, expect, it } from "vitest";
import type { NodeType } from "@/types";
import { placementNeeds } from "./placement";
import { nodepoolTypes } from "./node-type-choices";
import {
  addNodeType,
  chooseNodeType,
  clusterZeroProblem,
  moreNodeTypes,
  removeNodeType,
  rowTypes,
  setZoneReplicas,
  zonedRequest,
  zoneInfraEnvs,
  zoneProblems,
} from "./zone-form";
import { clusterNeeds } from "./zone-supply";

const zoned = (name: string, zones = ["az1", "az2", "az3"]): NodeType => ({
  name,
  zones: zones.map((zone) => ({ zone, infra_env: `${name}-${zone}`, confirmed: true })),
  source: "hub",
});
const C200 = zoned("c200-mtl");
const C203 = zoned("c203-mtl");
const G12 = zoned("g12-mtl", ["az1"]);
const TYPES = [C200, C203, G12];

describe("a logical nodepool over several node types (ADR-0075)", () => {
  it("adds a node type whose zones start at 0, and removes it with its rows", () => {
    const pool = addNodeType({ node_type: "c200-mtl", replicas: 2 }, "c203-mtl", TYPES);
    expect(moreNodeTypes(pool)).toEqual(["c203-mtl"]);
    expect(rowTypes(pool, TYPES)?.map((t) => t.name)).toEqual(["c200-mtl", "c203-mtl"]);
    expect(addNodeType(pool, "c203-mtl", TYPES)).toBe(pool); // once
    expect(addNodeType(pool, "c200-mtl", TYPES)).toBe(pool); // never its first
    const back = removeNodeType(setZoneReplicas(pool, "c200-mtl-az1", 1), "c203-mtl", TYPES);
    expect(back).toEqual({ node_type: "c200-mtl", replicas: 2, zone_replicas: { "c200-mtl-az1": 1 } });
    expect(rowTypes(back, TYPES)?.map((t) => t.name)).toEqual(["c200-mtl"]);
  });

  it("keeps the other node types' rows when the first is picked again", () => {
    const pool = setZoneReplicas(addNodeType({ node_type: "c200-mtl", replicas: 2 }, "c203-mtl", TYPES), "c203-mtl-az2", 3);
    const next = chooseNodeType(setZoneReplicas(pool, "c200-mtl-az1", 5), "g12-mtl", TYPES);
    expect(next.more_node_types).toEqual(["c203-mtl"]);
    expect(next.zone_replicas).toEqual({ "c203-mtl-az1": 0, "c203-mtl-az2": 3, "c203-mtl-az3": 0 });
    // Picking an added one first leaves it among the others no more
    expect(chooseNodeType(pool, "c203-mtl", TYPES).more_node_types).toBeUndefined();
  });

  it("shows a node type in one zone as a row once it is not alone", () => {
    expect(rowTypes({ node_type: "g12-mtl" }, TYPES)).toBeNull();
    const pool = addNodeType({ node_type: "g12-mtl", infra_env: "g12-mtl-az1", replicas: 2 }, "c203-mtl", TYPES);
    expect(rowTypes(pool, TYPES)?.map((t) => t.name)).toEqual(["g12-mtl", "c203-mtl"]);
    expect(zoneInfraEnvs(pool, TYPES)).toEqual(["g12-mtl-az1", "c203-mtl-az1", "c203-mtl-az2", "c203-mtl-az3"]);
  });

  it("sends every node type's zones in one list, 0 included, and needs only the rows above 0", () => {
    let pool = addNodeType({ node_type: "c200-mtl", replicas: 2, name_suffix: "primary" }, "c203-mtl", TYPES);
    pool = setZoneReplicas(setZoneReplicas(pool, "c200-mtl-az3", 0), "c203-mtl-az1", 1);
    const sent = zonedRequest({ nodepools: [pool] }, TYPES);
    expect(sent.nodepools).toEqual([
      {
        name_suffix: "primary",
        node_type: "c200-mtl",
        zones: [
          { infra_env: "c200-mtl-az1", replicas: 2 },
          { infra_env: "c200-mtl-az2", replicas: 2 },
          { infra_env: "c200-mtl-az3", replicas: 0 },
          { infra_env: "c203-mtl-az1", replicas: 1 },
          { infra_env: "c203-mtl-az2", replicas: 0 },
          { infra_env: "c203-mtl-az3", replicas: 0 },
        ],
      },
    ]);
    expect(placementNeeds(sent.nodepools)).toEqual(["c200-mtl-az1:2", "c200-mtl-az2:2", "c203-mtl-az1:1"]);
    expect(clusterNeeds({ nodepools: [pool] }, TYPES).get("c203-mtl")).toEqual(new Map([["az1", 1]]));
  });

  it("names the extra node types for the picker's list, and finds one the MCE lacks", () => {
    const pool = { node_type: "c200-mtl", more_node_types: ["c999-mtl"] };
    expect(nodepoolTypes({ nodepools: [pool] })).toEqual(["c200-mtl", "c999-mtl"]);
    expect(zoneProblems({ nodepools: [pool] }, TYPES)).toEqual({ 0: "This MCE has no node type c999-mtl: pick one it has" });
    const bad = setZoneReplicas(addNodeType({ node_type: "c200-mtl", replicas: 1 }, "c203-mtl", TYPES), "c203-mtl-az2", "x");
    expect(zoneProblems({ nodepools: [bad] }, TYPES)).toEqual({ 0: "c203-mtl · az2: replicas are a whole number of at least 0" });
  });

  it("lets a nodepool be at 0 everywhere, while another has a node", () => {
    const off = ["c200-mtl-az1", "c200-mtl-az2", "c200-mtl-az3"].reduce((p, key) => setZoneReplicas(p, key, 0), { node_type: "c200-mtl" } as Record<string, unknown>);
    expect(clusterZeroProblem({ nodepools: [off, { node_type: "g12-mtl", replicas: 1 }] }, TYPES)).toBeNull();
    expect(clusterZeroProblem({ nodepools: [off, { node_type: "g12-mtl", replicas: 0 }] }, TYPES)).toMatch(/needs one node at least/);
    expect(clusterZeroProblem({ nodepools: [off, { node_type: "g12-mtl", replicas: "" }] }, TYPES)).toBeNull(); // not a count yet
    expect(clusterZeroProblem({ nodepools: [off] }, null)).toBeNull();
  });
});

describe("a node type's unzoned InfraEnv beside its zones (ADR-0072's 2026-12-17 amendment)", () => {
  const withUnzoned: NodeType = { ...C203, zones: [{ zone: null, infra_env: "c203-mtl", confirmed: true }, ...C203.zones] };

  it("is one more row of an added node type, left out of the request at 0", () => {
    const pool = setZoneReplicas(addNodeType({ node_type: "c200-mtl", replicas: 1 }, "c203-mtl", [C200, withUnzoned]), "c203-mtl-az1", 2);
    expect(rowTypes(pool, [C200, withUnzoned])?.[1].zones.map((z) => z.infra_env)).toEqual(["c203-mtl", ...C203.zones.map((z) => z.infra_env)]);
    const zones = (zonedRequest({ nodepools: [pool] }, [C200, withUnzoned]).nodepools as { zones: { infra_env: string }[] }[])[0].zones;
    expect(zones.map((z) => z.infra_env)).toEqual([...C200.zones.map((z) => z.infra_env), ...C203.zones.map((z) => z.infra_env)]);
    const raised = setZoneReplicas(pool, "c203-mtl", 1);
    const sent = (zonedRequest({ nodepools: [raised] }, [C200, withUnzoned]).nodepools as { zones: { infra_env: string; replicas: number }[] }[])[0].zones;
    expect(sent).toContainEqual({ infra_env: "c203-mtl", replicas: 1 });
  });
});
