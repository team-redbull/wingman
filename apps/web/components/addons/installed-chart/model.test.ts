import { describe, expect, it } from "vitest";
import { toYaml } from "@/lib/values";
import type { ValueLayer } from "@/types/day2";
import { plannedFiles, type ChartEdit } from "./model";

const PATH = "sites/site1/prod/hosted/ocp4-prod-a-site1/bmhgen/values.yaml";
const DEPLOY = "sites/site1/prod/hosted/ocp4-prod-a-site1/bmhgen/bmhgen.yaml";

const layer = (values: Record<string, unknown>, exists = true): ValueLayer => ({
  role: "cluster",
  path: DEPLOY,
  exists,
  values,
  last_commit_id: null,
  problem: null,
});

const edit = (over: Partial<ChartEdit>): ChartEdit => ({
  overridePath: PATH,
  fleetDefault: false,
  draft: { replicas: 2 },
  baseline: { replicas: 1 },
  valuesEdited: true,
  overrideExists: true,
  versionChanged: false,
  version: null,
  inherited: "HEAD",
  ownDeployLayer: undefined,
  ...over,
});

describe("plannedFiles", () => {
  it("updates the values file it edits, before and after", () => {
    expect(plannedFiles(edit({}))).toEqual([
      { action: "update", path: PATH, before: toYaml({ replicas: 1 }), after: toYaml({ replicas: 2 }) },
    ]);
  });

  it("creates a values file that does not exist yet", () => {
    expect(plannedFiles(edit({ overrideExists: false }))).toEqual([{ action: "create", path: PATH, after: toYaml({ replicas: 2 }) }]);
  });

  it("deletes a fleet default's file once it is emptied, and only a fleet default's", () => {
    expect(plannedFiles(edit({ fleetDefault: true, draft: {} }))).toEqual([{ action: "delete", path: PATH }]);
    expect(plannedFiles(edit({ draft: {} }))[0].action).toBe("update");
  });

  it("writes nothing when nothing changed", () => {
    expect(plannedFiles(edit({ valuesEdited: false }))).toEqual([]);
  });

  it("pins a revision in the cluster's deploy layer, and unpins it back to the inherited one", () => {
    const pinned = plannedFiles(edit({ valuesEdited: false, versionChanged: true, version: "release-2", ownDeployLayer: layer({ syncWave: 1 }) }));
    expect(pinned).toEqual([
      { action: "update", path: DEPLOY, before: toYaml({ syncWave: 1 }), after: toYaml({ syncWave: 1, targetRevision: "release-2" }) },
    ]);
    const unpinned = plannedFiles(
      edit({ valuesEdited: false, versionChanged: true, version: "HEAD", ownDeployLayer: layer({ targetRevision: "release-2", syncWave: 1 }) })
    );
    expect(unpinned[0]).toMatchObject({ action: "update", after: toYaml({ syncWave: 1 }) });
  });

  it("creates the deploy layer for a first pin, and deletes it when the pin was all it held", () => {
    expect(
      plannedFiles(edit({ valuesEdited: false, versionChanged: true, version: "release-2", ownDeployLayer: layer({}, false) }))
    ).toEqual([{ action: "create", path: DEPLOY, after: toYaml({ targetRevision: "release-2" }) }]);
    expect(
      plannedFiles(edit({ valuesEdited: false, versionChanged: true, version: "HEAD", ownDeployLayer: layer({ targetRevision: "release-2" }) }))
    ).toEqual([{ action: "delete", path: DEPLOY }]);
  });

  it("plans no deploy change before the preview has read the layer", () => {
    expect(plannedFiles(edit({ valuesEdited: false, versionChanged: true, version: "release-2" }))).toEqual([]);
  });
});
