import { describe, expect, it } from "vitest";
import type { MceZones, NodeType } from "@/types";
import {
  nodepoolTypes, takesTyped, typeable, typedNodeType, uncheckedInfraEnvs, uncheckedWhy, withTyped,
} from "./node-type-choices";
import { zonedRequest, zoneProblems } from "./zone-form";

const LEGACY = "dell-r660-site1-128c-1024gb-5tb";
const zonesOf = (source: MceZones["source"], zones: string[], unread: MceZones["unread"] = source === "hub" ? null : "status-off"): MceZones => ({
  mce: "ocp4-prod-mce-site1-a", site: "site1", source, unread, detail: null,
  zones: zones.map((zone) => ({ zone, confirmed: source === "hub", seen_in: [] })),
});
const OFF = zonesOf("day1", ["az1", "az2", "az3"]);
const HUB = zonesOf("hub", ["az1", "az2"]);
const HUB_TYPES: NodeType[] = [
  { name: "r760-mtl", source: "hub", zones: ["az1", "az2"].map((z) => ({ zone: z, infra_env: `r760-mtl-${z}`, confirmed: true })) },
];

describe("a node type the list lacks, where the MCE is not read", () => {
  it("of the convention, spreads over every zone of the site, each <node type>-<zone>, none confirmed", () => {
    expect(typedNodeType("c200-kv2", OFF)).toEqual({
      name: "c200-kv2",
      source: "day1",
      zones: ["az1", "az2", "az3"].map((z) => ({ zone: z, infra_env: `c200-kv2-${z}`, confirmed: false })),
    });
  });

  it("off the convention, is one NodePool on that name: a legacy InfraEnv, or one typed with its zone", () => {
    expect(typedNodeType(LEGACY, OFF).zones).toEqual([{ zone: null, infra_env: LEGACY, confirmed: false }]);
    expect(typedNodeType("c200-kv2-az1", OFF).zones).toEqual([{ zone: "az1", infra_env: "c200-kv2-az1", confirmed: false }]);
  });

  it("with no zone known, has none: the form asks for the zone", () => {
    expect(typedNodeType("c200-mtl", null).zones).toEqual([]);
    const types = withTyped([], null, ["c200-mtl"]);
    expect(zoneProblems({ nodepools: [{ node_type: "c200-mtl" }] }, types)).toEqual({
      0: "No zone is known on this MCE for node type c200-mtl: type it with its zone, like c200-mtl-az1",
    });
  });

  it("of the convention is spread; the repo's own one, with its unzoned InfraEnv's row, is kept", () => {
    const spread = ["c300-mtl-az1", "c300-mtl-az2", "c300-mtl-az3"];
    expect(typedNodeType("c300-mtl", OFF).zones.map((z) => z.infra_env)).toEqual(spread);
    const typed = withTyped([], OFF, ["c300-mtl"]);
    expect(zonedRequest({ nodepools: [{ node_type: "c300-mtl", replicas: 2 }] }, typed).nodepools).toEqual([
      { node_type: "c300-mtl", zones: spread.map((infra_env) => ({ infra_env, replicas: 2 })) },
    ]);
    const zones = ["c300-mtl", ...spread].map((infra_env) => ({ zone: infra_env.slice(9) || null, infra_env, confirmed: false }));
    const listed: NodeType[] = [{ name: "c300-mtl", source: "day1", zones }];
    expect(withTyped(listed, OFF, ["c300-mtl"])).toEqual(listed);
  });

  it("is only a DNS label", () => {
    expect(typeable("c200-mtl")).toBe(true);
    expect(typeable("C200 mtl")).toBe(false);
    expect(typeable("")).toBe(false);
  });
});

describe("the node types the form works with", () => {
  it("adds each nodepool's node type the repo's list lacks, once", () => {
    const listed: NodeType[] = [{ name: LEGACY, source: "day1", zones: [{ zone: null, infra_env: LEGACY, confirmed: false }] }];
    const named = nodepoolTypes({ nodepools: [{ node_type: "c200-kv2" }, { node_type: " c200-kv2 " }, { node_type: LEGACY }, {}] });
    expect(named).toEqual(["c200-kv2", "c200-kv2", LEGACY]);
    expect(withTyped(listed, OFF, named).map((t) => t.name)).toEqual([LEGACY, "c200-kv2"]);
  });

  it("with the hub's list, is that list alone: a name it lacks is a node type the MCE does not have", () => {
    expect(takesTyped(HUB)).toBe(false);
    expect(withTyped(HUB_TYPES, HUB, ["c200-kv2"])).toEqual(HUB_TYPES);
    expect(zoneProblems({ nodepools: [{ node_type: "c200-kv2" }] }, HUB_TYPES)[0]).toBe(
      "This MCE has no node type c200-kv2: pick one it has"
    );
  });

  it("sends a typed node type of the convention as every zone, and a legacy one as its InfraEnv", () => {
    const vars = { nodepools: [{ node_type: "c200-kv2", replicas: 1 }, { node_type: LEGACY, replicas: 2 }] };
    const types = withTyped([], OFF, nodepoolTypes(vars));
    expect(zonedRequest(vars, types).nodepools).toEqual([
      { node_type: "c200-kv2", zones: ["az1", "az2", "az3"].map((z) => ({ infra_env: `c200-kv2-${z}`, replicas: 1 })) },
      { infra_env: LEGACY, replicas: 2 },
    ]);
  });
});

describe("the review's InfraEnvs not checked on the MCE", () => {
  const request = [
    { node_type: "c200-kv2", zones: [{ infra_env: "c200-kv2-az1", replicas: 1 }, { infra_env: "c200-kv2-az2", replicas: 0 }] },
    { infra_env: LEGACY, replicas: 2 },
    { infra_env: LEGACY, replicas: 1 },
  ];

  it("are every InfraEnv the request names, once, where day1 did not read the MCE", () => {
    expect(uncheckedInfraEnvs(request, withTyped([], OFF, ["c200-kv2"]), OFF)).toEqual(["c200-kv2-az1", "c200-kv2-az2", LEGACY]);
  });

  it("are none with the hub's list", () => {
    expect(uncheckedInfraEnvs(request, HUB_TYPES, HUB)).toEqual([]);
  });

  it("say why in a few words", () => {
    expect(uncheckedWhy(OFF)).toBe("live status is off");
    expect(uncheckedWhy(zonesOf("day1", [], "hub-unreadable"))).toBe("the MCE could not be read");
    expect(uncheckedWhy(null)).toBe("the MCE's InfraEnvs were not read");
  });
});
