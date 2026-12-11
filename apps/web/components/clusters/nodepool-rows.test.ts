import { describe, expect, it } from "vitest";
import type { NodePoolNodes, NodePoolValues } from "@/types";
import { infraEnvOf, matchPool, nodepoolRows, rowText } from "./nodepool-rows";

const pool = (name: string, agent_selector: string | null = null): NodePoolNodes => ({
  name, wanted: 2, autoscaling: null, ready: 2, version: "4.19.3", upgrade_type: "InPlace", agent_selector,
  update: null, problems: [], free_agents: null, nodes: [],
});

const entry = (name: string | null, infra_env_name: string | null, replicas: number | null = 2): NodePoolValues => ({
  name, infra_env_name, replicas, allow_deletion: null, configs: [], node_labels: {}, tuning_config: null,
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

describe("the card's rows", () => {
  const file = [entry(null, "r760-mtl-az1"), entry("gpu", "c240-mtl-az1", null)];

  it("are the file's nodepools by their own name when the MCE is not read", () => {
    const rows = nodepoolRows(file, [], null);
    expect(rows.map((r) => [r.key, r.kind === "file" ? r.poolName : null, r.pool])).toEqual([
      ["file-0", null, null], ["file-1", "gpu", null],
    ]);
  });

  it("match each nodepool to its NodePool, then list the MCE's the file does not", () => {
    const pools = [pool("web-r760-mtl-az1", `${LABEL}=r760-mtl-az1`), pool("gpu", `${LABEL}=c240-mtl-az1`), pool("infra", `${LABEL}=c240-mtl-az1`)];
    const rows = nodepoolRows(file, pools, "web");
    expect(rows.map((r) => [r.key, r.kind === "file" ? r.poolName : null, r.pool?.name])).toEqual([
      ["file-0", "web-r760-mtl-az1", "web-r760-mtl-az1"], ["file-1", "gpu", "gpu"], ["mce-infra", null, "infra"],
    ]);
  });

  it("say what a file's row and an MCE's row show", () => {
    const [derived, named] = nodepoolRows(file, [], "web");
    expect(rowText(derived)).toEqual({
      label: "web-r760-mtl-az1", infraEnv: "r760-mtl-az1", poolName: "web-r760-mtl-az1", replicas: 2, testId: "nodepool-row-0",
    });
    expect(rowText(named)).toMatchObject({ label: "gpu", poolName: "gpu", replicas: "—" });
    expect(rowText(nodepoolRows([entry(null, null)], [], null)[0])).toMatchObject({ label: "this nodepool", infraEnv: null, poolName: null });
    const scaling = { ...pool("infra", `${LABEL}=c240-mtl-az1`), wanted: null, autoscaling: { min: 1, max: 4 } };
    expect(rowText({ key: "mce-infra", kind: "mce", pool: scaling })).toEqual({
      label: "infra", infraEnv: "c240-mtl-az1", poolName: "infra", replicas: "1–4", testId: "nodepool-row-mce-infra",
    });
    expect(rowText({ key: "mce-infra", kind: "mce", pool: { ...scaling, autoscaling: null } }).replicas).toBe("—");
  });
});
