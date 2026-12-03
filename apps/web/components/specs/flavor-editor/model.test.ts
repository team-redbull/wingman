import { describe, expect, it } from "vitest";
import type { ClusterSpec, TemplateField } from "@/types";
import {
  buildDocument,
  draftFromSpec,
  draftIssues,
  isLockable,
  legacyReplicas,
  legacyReplicasText,
  newDraft,
  otherPoolInputs,
  setNodepoolValue,
  valueLines,
} from "./model";

const CONFIGS = [{ name: "nm-conf", hardware: "dell" }, { name: "workers-chrony-configuration" }];

/** A flavor saved before 3.75.0: three nodepools at 1:2:1, the first one's replicas locked. */
const LEGACY: ClusterSpec = {
  apiVersion: "wingman.io/v1",
  kind: "ClusterSpec",
  metadata: { name: "agent-zones", description: "", version: "1.0.0", labels: {} },
  spec: {
    day1: {
      variables: [],
      structure: { nodepools: [{}, {}, {}] },
      locked_paths: ["nodepools[0].replicas", "nodepools[0].configs"],
      template: "",
      values: {
        nodepools: [
          { node_type: "r760-mtl", replicas: 3, configs: CONFIGS },
          { replicas: 6, configs: CONFIGS },
          { replicas: 3 },
        ],
      },
      nodepool_ratio: [1, 2, 1],
    },
    day2: { addons: [] },
  },
};

describe("a flavor never sets replicas", () => {
  it("is not a lockable input, nor another input of a nodepool", () => {
    expect(isLockable("nodepools[0].replicas")).toBe(false);
    expect(isLockable("nodepools[0].configs")).toBe(true);
    const schema: TemplateField[] = [
      { name: "nodepools", type: "list", required: true, fields: [{ name: "replicas", type: "string", required: false, default: 2 }, { name: "zone_hint", type: "string", required: false }] },
    ];
    expect(otherPoolInputs(schema, { replicas: 3 }).map((i) => i.name)).toEqual(["zone_hint"]);
  });

  it("is dropped from a loaded flavor: no preset, no lock, no ratio, and nothing to fix", () => {
    const draft = draftFromSpec(LEGACY);
    expect(draft.locked).toEqual(["nodepools[0].configs"]);
    expect(draft.values).toEqual({ nodepools: [{ node_type: "r760-mtl", configs: CONFIGS }, { configs: CONFIGS }, {}] });
    expect(draftIssues(draft, undefined, { version: () => null })).toEqual([]);
    expect(valueLines(draft).locked.map((l) => l.path)).toEqual(["nodepools[0].configs"]);
  });

  it("is dropped by the next save, ratio included", () => {
    const day1 = buildDocument(draftFromSpec(LEGACY), LEGACY).spec.day1;
    expect(day1).not.toHaveProperty("nodepool_ratio");
    expect(day1.locked_paths).toEqual(["nodepools[0].configs"]);
    expect(JSON.stringify(day1.values)).not.toContain("replicas");
    // Whatever the draft holds: a save never sends them
    const set = setNodepoolValue(newDraft([]), 0, "replicas", 4);
    expect(buildDocument({ ...set, locked: ["nodepools[0].replicas"] }, null).spec.day1).toMatchObject({ locked_paths: [], values: {} });
  });

  it("stays in the saved side of the review's diff", () => {
    const stored = buildDocument(draftFromSpec(LEGACY, { asStored: true }), LEGACY, { asStored: true }).spec.day1;
    expect(stored.nodepool_ratio).toEqual([1, 2, 1]);
    expect(stored.locked_paths).toEqual(["nodepools[0].replicas", "nodepools[0].configs"]);
    expect((stored.values?.nodepools as { replicas: number }[]).map((p) => p.replicas)).toEqual([3, 6, 3]);
  });

  it("is said of a flavor that still sets some, in a few words", () => {
    const legacy = legacyReplicas(LEGACY);
    expect(legacy).toEqual({ presets: [3, 6, 3], locked: [0], ratio: [1, 2, 1] });
    expect(legacyReplicasText(legacy!)).toBe("nodepool 1 at 3, locked; nodepool 2 at 6; nodepool 3 at 3; ratio 1:2:1");
    const lockOnly: ClusterSpec = { ...LEGACY, spec: { ...LEGACY.spec, day1: { ...LEGACY.spec.day1, values: {}, nodepool_ratio: [] } } };
    expect(legacyReplicasText(legacyReplicas(lockOnly)!)).toBe("nodepool 1 locked");
    const none: ClusterSpec = { ...LEGACY, spec: { ...LEGACY.spec, day1: { ...LEGACY.spec.day1, locked_paths: [], values: { nodepools: [{ configs: CONFIGS }] }, nodepool_ratio: [] } } };
    expect(legacyReplicas(none)).toBeNull();
    expect(legacyReplicas(undefined)).toBeNull();
  });
});
