import { describe, expect, it } from "vitest";
import { addNodepool, newDraft, setNodepoolValue, setTopValue, type FlavorDraft } from "./model";
import {
  addonsSummary,
  basicsSummary,
  nodepoolSummary,
  nodepoolsSummary,
  poolIndexOf,
  problemCounts,
  readCollapsed,
  sectionOf,
  writeCollapsed,
} from "./parts";

const DEFAULTS = [{ name: "nm-conf", hardware: "dell" }, { name: "workers-chrony-configuration" }];

/** A new flavor of `types.length` nodepools, each preset to its node type (none for `undefined`). */
function draftOf(...types: (string | undefined)[]): FlavorDraft {
  let draft = newDraft(DEFAULTS);
  for (let i = 1; i < types.length; i++) draft = addNodepool(draft, DEFAULTS);
  return types.reduce<FlavorDraft>((d, t, i) => setNodepoolValue(d, i, "node_type", t), draft);
}

/** A Storage in memory; `broken` throws on every call, as a blocked one does. */
function memoryStorage(broken = false): Storage {
  const items = new Map<string, string>();
  const guard = () => {
    if (broken) throw new Error("SecurityError");
  };
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (k) => (guard(), items.get(k) ?? null),
    setItem: (k, v) => (guard(), void items.set(k, v)),
    removeItem: (k) => (guard(), void items.delete(k)),
  };
}

describe("where a field is", () => {
  it("is Nodepools for a nodepool's field or the rule's, else Basics", () => {
    expect(sectionOf("nodepools[1].node_type")).toBe("nodepools");
    expect(sectionOf("nodepools[*].configs")).toBe("nodepools");
    expect(sectionOf("metadata.name")).toBe("basics");
    expect(sectionOf("owner_merkaz")).toBe("basics");
  });

  it("names the nodepool of a nodepool's field only", () => {
    expect(poolIndexOf("nodepools[12].configs[0]")).toBe(12);
    expect(poolIndexOf("nodepools[*].tuning_config")).toBeNull();
    expect(poolIndexOf("platform")).toBeNull();
  });

  it("counts problems by part and by nodepool", () => {
    expect(problemCounts(["metadata.name", "nodepools[0].node_type", "nodepools[0].configs", "nodepools[2].configs", "nodepools[*].configs"])).toEqual({
      sections: { basics: 1, nodepools: 4, addons: 0, review: 0 },
      pools: { 0: 2, 2: 1 },
    });
  });
});

describe("a collapsed part's line", () => {
  it("gives Basics' name, version and platform, and says what is missing", () => {
    const draft = { ...newDraft(DEFAULTS), name: "agent-baseline" };
    expect(basicsSummary(draft)).toBe("agent-baseline · v1.0.0");
    expect(basicsSummary(setTopValue(draft, "platform", "kubevirt"))).toBe("agent-baseline · v1.0.0 · KubeVirt");
    expect(basicsSummary({ ...draft, name: " ", version: "" })).toBe("No name yet · no version");
  });

  it("counts the nodepools and names their node types once each, never replicas (each cluster's)", () => {
    expect(nodepoolsSummary(draftOf("c200-mtl", "r760-mtl", "c200-mtl"))).toBe("3 nodepools · c200-mtl · r760-mtl");
    expect(nodepoolsSummary(draftOf(undefined))).toBe("1 nodepool");
    expect(nodepoolsSummary({ ...newDraft([]), structure: {}, keys: [] })).toBe("No nodepools: each cluster adds its own");
  });

  it("gives a nodepool's name, its node type, else its InfraEnv or network hardware, and its machine configs", () => {
    const draft = draftOf(undefined);
    expect(nodepoolSummary(draft, 0)).toBe("no name yet · dell · 2 machine configs");
    const named = setNodepoolValue(draft, 0, "name_suffix", "primary");
    expect(nodepoolSummary(named, 0)).toBe("primary · dell · 2 machine configs");
    expect(nodepoolSummary(setNodepoolValue(named, 0, "infra_env", "dell-r660-site1"), 0)).toBe("primary · dell-r660-site1 · 2 machine configs");
    // A node type is what a customer picks first (ADR-0072), after the nodepool's name (ADR-0075)
    expect(nodepoolSummary(setNodepoolValue(named, 0, "node_type", "c200-mtl"), 0)).toBe("primary · c200-mtl · 2 machine configs");
    expect(nodepoolSummary(newDraft([]), 0)).toBe("no name yet · no machine configs");
  });

  it("lists the add-ons in install order", () => {
    const addon = (name: string) => ({ team: "platform", name, version: "HEAD", overrideable: [] });
    expect(addonsSummary(newDraft([]))).toBe("No add-ons");
    expect(addonsSummary({ ...newDraft([]), addons: [addon("cert-manager")] })).toBe("1 add-on: cert-manager");
    expect(addonsSummary({ ...newDraft([]), addons: [addon("b"), addon("a")] })).toBe("2 add-ons: b, a");
  });
});

describe("the parts a viewer collapsed", () => {
  it("are remembered per flavor, in the editor's order, and forgotten when all are open", () => {
    const storage = memoryStorage();
    writeCollapsed(storage, "agent-dell", ["addons", "basics"]);
    expect(readCollapsed(storage, "agent-dell")).toEqual(["basics", "addons"]);
    expect(readCollapsed(storage, "agent-other")).toEqual([]);
    writeCollapsed(storage, "agent-dell", []);
    expect(storage.length).toBe(0);
  });

  it("are none when the stored value is not a list of parts, or storage cannot be used", () => {
    const storage = memoryStorage();
    storage.setItem("wingman:flavor-editor:collapsed:x", "{not json");
    expect(readCollapsed(storage, "x")).toEqual([]);
    storage.setItem("wingman:flavor-editor:collapsed:x", JSON.stringify(["review", "nodepools", 3]));
    expect(readCollapsed(storage, "x")).toEqual(["nodepools"]);
    expect(readCollapsed(undefined, "x")).toEqual([]);
    expect(readCollapsed(memoryStorage(true), "x")).toEqual([]);
    expect(() => writeCollapsed(memoryStorage(true), "x", ["basics"])).not.toThrow();
  });
});
