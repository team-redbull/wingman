import { describe, expect, it } from "vitest";
import type { FlavorLocks } from "@/components/clusters/create/flavor-locks";
import { filePolicies } from "@/lib/nodepool-policy";
import type { MceZones, NodeType } from "@/types";
import { addOptions, knownTypes, typedAddOption } from "./add-type";
import { baseReplicas, cellChange, poolSignatures } from "./changes";
import { configChips, poolLocks } from "./config";
import { poolViews, type Entry } from "./model";
import { poolPolicy, withPoolPolicy } from "./policy";

const KEY = "redbull.io/scale-down-policy";
const FILE = `nodepool:
- infraEnvName: c200-mtl-az1
  name: c200-mtl-az1-primary
  replicas: 2
- infraEnvName: c200-mtl-az2
  name: c200-mtl-az2-primary
  annotations:
    ${KEY}: least-requested  # quiet nodes first
  replicas: 1
- infraEnvName: dell-a
  name: storage
  replicas: 1
`;

describe("one scale-down policy per logical nodepool (ADR-0075's 2026-12-18 amendment)", () => {
  it("reads its NodePools' one policy, Mixed while they differ, nothing without a NodePool", () => {
    const policies = filePolicies(FILE);
    expect(poolPolicy(policies, [0, 1])).toBe("mixed");
    expect(poolPolicy(policies, [1])).toEqual({ policy: "least-requested" });
    expect(poolPolicy(policies, [0, 2])).toEqual({ policy: null });
    expect(poolPolicy(policies, [])).toBeNull();
  });

  it("writes the chosen policy on every NodePool of it, and none for the platform default, every other line kept", () => {
    const chosen = withPoolPolicy(FILE, [0, 1], "fewest-pods");
    expect(chosen).toBe(
      FILE.replace("  replicas: 2\n", `  replicas: 2\n  annotations:\n    ${KEY}: fewest-pods\n`).replace(
        `${KEY}: least-requested  # quiet nodes first`,
        `${KEY}: fewest-pods  # quiet nodes first`
      )
    );
    expect(poolPolicy(filePolicies(chosen!), [0, 1])).toEqual({ policy: "fewest-pods" });
    const cleared = withPoolPolicy(chosen!, [0, 1], null);
    expect(cleared).toBe(FILE.replace(`  annotations:\n    ${KEY}: least-requested  # quiet nodes first\n`, ""));
  });

  it("writes nothing when one NodePool's annotations are in a layout it cannot edit", () => {
    const flow = FILE.replace(`  annotations:\n    ${KEY}: least-requested  # quiet nodes first\n`, `  annotations: {${KEY}: least-requested}\n`);
    expect(withPoolPolicy(flow, [0, 1], "fewest-pods")).toBeNull();
  });
});

const zoned = (name: string, source: NodeType["source"] = "hub"): NodeType => ({
  name,
  zones: ["az1", "az2", "az3"].map((zone) => ({ zone, infra_env: `${name}-${zone}`, confirmed: source === "hub" })),
  source,
});
const zones = (source: MceZones["source"]): MceZones => ({
  mce: "ocp4-prod-mce-site1-a",
  site: "site1",
  source,
  unread: source === "hub" ? null : "status-off",
  detail: null,
  zones: ["az1", "az2", "az3"].map((zone) => ({ zone, confirmed: source === "hub", seen_in: [] })),
});
const entry = (infraEnv: string, name: string, replicas: number, extra: Entry = {}): Entry => ({ infraEnvName: infraEnv, name, replicas, ...extra });

describe("Add node type takes a typed node type (ADR-0075's 2026-12-18 amendment)", () => {
  const used = new Set(["c200-mtl"]);

  it("offers the MCE's node types the nodepool does not use", () => {
    expect(addOptions([zoned("c200-mtl"), zoned("c203-mtl")], used).map((o) => o.value)).toEqual(["c203-mtl"]);
    expect(addOptions(null, used)).toEqual([]);
  });

  it("offers a typed node type of the convention, spread over the zones, only off the hub", () => {
    expect(typedAddOption("c200-kv2", zones("day1"), used)).toMatchObject({ value: "c200-kv2", description: expect.stringContaining("az1, az2, az3") });
    expect(typedAddOption("c200-kv2", zones("hub"), used)).toBeNull();
    expect(typedAddOption("c200-mtl", zones("day1"), used)).toBeNull(); // already the nodepool's
    expect(typedAddOption("c200-mtl-az1", zones("day1"), used)).toBeNull(); // an InfraEnv, not a node type
    expect(typedAddOption("c200-kv2", { ...zones("day1"), zones: [] }, used)).toBeNull(); // no zone to spread over
  });

  it("gives a typed node type a row per zone, none of them a NodePool yet", () => {
    const listed = [zoned("c200-mtl", "day1")];
    const added = { primary: ["c200-kv2"] };
    const known = knownTypes(listed, zones("day1"), added);
    const { pools } = poolViews([entry("c200-mtl-az1", "c200-mtl-az1-primary", 2)], ["primary"], known, added);
    expect(pools[0].types.map((t) => [t.nodeType, t.rows.map((r) => `${r.name}:${r.index}`)])).toEqual([
      ["c200-mtl", ["c200-mtl-az1-primary:0", "c200-mtl-az2-primary:null", "c200-mtl-az3-primary:null"]],
      ["c200-kv2", ["c200-kv2-az1-primary:null", "c200-kv2-az2-primary:null", "c200-kv2-az3-primary:null"]],
    ]);
    expect(knownTypes(undefined, zones("day1"), added)).toBeUndefined();
    expect(knownTypes(listed, zones("hub"), added)).toEqual(listed);
  });
});

describe("a card's configuration, locks and changes", () => {
  const locks: FlavorLocks = { values: new Map<string, unknown>([["nodepools[1].node_labels", { a: "b" }], ["nodepools[0].scale_down_policy", "fewest-pods"]]), rule: [{ name: "nm-conf" }], tuning: null };

  it("reads the flavor's locks on a nodepool by its position, the rules on every one", () => {
    expect(poolLocks(locks, 0)).toEqual({ configs: true, tuning: false, labels: false, policy: true });
    expect(poolLocks(locks, 1)).toEqual({ configs: true, tuning: false, labels: true, policy: false });
    expect(poolLocks(locks, -1)).toEqual({ configs: true, tuning: false, labels: false, policy: false });
    expect(poolLocks(null, 0)).toEqual({ configs: false, tuning: false, labels: false, policy: false });
  });

  it("shows configs, tuning profiles and node labels, never the zone label", () => {
    const first = entry("c200-mtl-az1", "c200-mtl-az1-primary", 2, {
      configs: [{ name: "nm-conf-x-dell" }, { name: "workers-chrony-configuration" }],
      tuningConfig: ["tuned-readahead"],
      nodeLabels: { "topology.kubernetes.io/zone": "az1", "node-role.kubernetes.io/infra": "", tier: "gold" },
    });
    expect(configChips(first, poolLocks(locks, 1)).map((c) => [c.kind, c.text, c.locked])).toEqual([
      ["config", "nm-conf-x-dell", true],
      ["config", "workers-chrony-configuration", true],
      ["tuning", "tuned-readahead", false],
      ["label", "node-role.kubernetes.io/infra", true],
      ["label", "tier=gold", true],
    ]);
    expect(configChips(undefined, poolLocks(locks, 1))).toEqual([]);
  });

  it("says what each zone's NodePool was when the edit began, and whether a nodepool changed", () => {
    const base = [entry("c200-mtl-az1", "c200-mtl-az1-primary", 2), entry("c200-mtl-az2", "c200-mtl-az2-primary", 0)];
    const was = baseReplicas(base);
    const row = (name: string, index: number | null, replicas: number) => ({ zone: "az1", infraEnv: "x", name, index, replicas, byAgentLabel: false });
    expect(cellChange(row("c200-mtl-az1-primary", 0, 3), was)).toEqual({ kind: "kept", was: 2, changed: true });
    expect(cellChange(row("c200-mtl-az1-primary", 0, 2), was)).toEqual({ kind: "kept", was: 2, changed: false });
    expect(cellChange(row("c200-mtl-az2-primary", null, 0), was)).toEqual({ kind: "deleted", was: 0, changed: true });
    expect(cellChange(row("c200-mtl-az3-primary", 2, 1), was)).toEqual({ kind: "added", was: null, changed: true });
    expect(cellChange(row("c200-mtl-az3-primary", null, 0), was)).toEqual({ kind: "none", was: null, changed: false });

    const before = poolSignatures(base, ["primary", "replicas"]);
    const after = poolSignatures([base[1], { ...base[0], replicas: 3 }], ["primary", "replicas"]);
    expect(after.get("primary")).not.toBe(before.get("primary"));
    expect(after.get("replicas")).toBe(before.get("replicas"));
    expect(poolSignatures([base[1], base[0]], ["primary"]).get("primary")).toBe(before.get("primary")); // order alone is no change
  });
});
