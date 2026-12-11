import { describe, expect, it } from "vitest";
import type { NodePoolNodes } from "@/types";
import { infraEnvOf, matchPool } from "./nodepool-rows";

const pool = (name: string, agent_selector: string | null = null): NodePoolNodes => ({
  name, wanted: 2, autoscaling: null, ready: 2, version: "4.19.3", upgrade_type: "InPlace", agent_selector,
  update: null, problems: [], free_agents: null, nodes: [],
});

const LABEL = "infraenvs.agent-install.openshift.io";

describe("the MCE's NodePool for a file's nodepool", () => {
  const pools = [pool("web-r760-mtl-az1", `${LABEL}=r760-mtl-az1`), pool("gpu", `${LABEL}=c240-mtl-az1`), pool("spare", `${LABEL}=c240-mtl-az1`)];

  it("is the one with its own name, else the name the chart derives from the InfraEnv", () => {
    expect(matchPool(pools, { name: "gpu", infraEnv: "r760-mtl-az1", clusterName: "web" })?.name).toBe("gpu");
    expect(matchPool(pools, { name: null, infraEnv: "r760-mtl-az1", clusterName: "web" })?.name).toBe("web-r760-mtl-az1");
  });

  it("falls back to the one pool selecting its InfraEnv that no other nodepool takes by name", () => {
    expect(matchPool(pools, { name: "renamed", infraEnv: "r760-mtl-az1", clusterName: "other" })?.name).toBe("web-r760-mtl-az1");
    expect(matchPool(pools, { name: "renamed", infraEnv: "c240-mtl-az1", clusterName: "web" })).toBeNull();
    expect(matchPool(pools, { name: "renamed", infraEnv: "c240-mtl-az1", clusterName: "web" }, new Set(["gpu"]))?.name).toBe("spare");
  });

  it("is none without a name or an InfraEnv that finds one", () => {
    expect(matchPool(pools, { name: null, infraEnv: null, clusterName: "web" })).toBeNull();
    expect(matchPool(pools, { name: "absent", infraEnv: null, clusterName: "web" })).toBeNull();
    expect(matchPool([], { name: null, infraEnv: "r760-mtl-az1", clusterName: "web" })).toBeNull();
  });
});

describe("the InfraEnv a NodePool draws on", () => {
  it("is read from its selector, one InfraEnv's label or the list it draws from", () => {
    expect(infraEnvOf(pool("a", `${LABEL}=r760-mtl-az1`))).toBe("r760-mtl-az1");
    expect(infraEnvOf(pool("a", `${LABEL}=r760-mtl-az1,redbull.io/claimed notin (true)`))).toBe("r760-mtl-az1");
    expect(infraEnvOf(pool("a", `${LABEL} in (r760-mtl-az1, r760-mtl-az2)`))).toBe("r760-mtl-az1, r760-mtl-az2");
  });

  it("is none without a selector or without the InfraEnv label in it", () => {
    expect(infraEnvOf(pool("a"))).toBeNull();
    expect(infraEnvOf(pool("a", "redbull.io/flavor=c200"))).toBeNull();
  });
});
