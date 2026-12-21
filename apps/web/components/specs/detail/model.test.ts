import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { RolloutStatus, SpecCommit, SpecDrift } from "@/types";
import {
  deleteBlockedReason, doesNotLoad, driftSummary, fileHeading, flavorTabs, followText, rolloutLine, sortedDrift, specProblemTitle,
} from "./model";

const row = (cluster: string, over: Partial<SpecDrift> = {}): SpecDrift => ({
  cluster, site: "site1", mce: "mce-1", state: "in_sync", is_drifted: false, spec_version: "1.0.0", error: null, update: null, ...over,
});
const update = { version: "1.1.0", merge_request: null } as unknown as SpecDrift["update"];

describe("the flavor page model", () => {
  it("titles a flavor that does not load (it can still be deleted) and one that does not exist", () => {
    const problem = (status: number, code: string) => new ApiError(status, { code, detail: code } as never, code);
    expect(doesNotLoad(problem(422, "VALIDATION_ERROR"))).toBe(true);
    expect(specProblemTitle(problem(422, "VALIDATION_ERROR"))).toMatch(/does not load\. Fix it in GitLab, or delete the flavor\.$/);
    expect(specProblemTitle(problem(404, "NOT_FOUND"))).toBe("No flavor by this name.");
    expect(doesNotLoad(problem(503, "UPSTREAM_UNAVAILABLE"))).toBe(false);
    expect(specProblemTitle(problem(503, "UPSTREAM_UNAVAILABLE"))).toBeUndefined();
    expect(specProblemTitle(new Error("offline"))).toBeUndefined();
  });

  it("counts the clusters in the Clusters tab once they are read", () => {
    expect(flavorTabs(undefined).map((t) => t.label)).toEqual(["Overview", "Clusters", "Drift", "History"]);
    expect(flavorTabs(0)[1].label).toBe("Clusters (0)");
    expect(flavorTabs(3)[1]).toEqual({ id: "clusters", label: "Clusters (3)" });
    // Another network's copy has no history (ADR-0081)
    expect(flavorTabs(3, false).map((t) => t.id)).toEqual(["overview", "clusters", "drift"]);
  });

  it("refuses a delete while clusters follow the flavor, and while that is being checked", () => {
    expect(followText(1)).toBe("1 cluster follows");
    expect(deleteBlockedReason(true, 0)).toBe("Checking which clusters follow this flavor…");
    expect(deleteBlockedReason(false, 0)).toBeNull();
    expect(deleteBlockedReason(false, 2)).toMatch(/^2 clusters follow this flavor, so it can't be deleted\. Move them/);
  });

  it("says what the rollout still has open, that it is done, or nothing when no cluster follows", () => {
    const status = (over: Partial<RolloutStatus>): RolloutStatus =>
      ({ spec_name: "web", version: "1.1.0", running: false, last_run: null, counts: {}, clusters: [{}], ...over }) as RolloutStatus;
    expect(rolloutLine(undefined)).toBeNull();
    expect(rolloutLine(status({ version: null }))).toBeNull();
    expect(rolloutLine(status({ clusters: [] }))).toBeNull();
    expect(rolloutLine(status({}))).toBe("every cluster is on v1.1.0");
    expect(rolloutLine(status({ counts: { merge_request_open: 2 } as RolloutStatus["counts"] }))).toBe("2 MRs open");
  });

  it("counts each displayed state, and an update is never drift", () => {
    const summary = driftSummary([row("a", { state: "drifted" }), row("b", { update }), row("c"), row("d", { state: "unknown" })]);
    expect(summary.counts).toEqual([
      { state: "drifted", count: 1 },
      { state: "unknown", count: 1 },
      { state: "update_available", count: 1 },
      { state: "in_sync", count: 1 },
    ]);
    expect(summary).toMatchObject({ allInSync: false, anyDrifted: true, anyUpdate: true });
  });

  it("is all in sync only with clusters, every one on the newest version", () => {
    expect(driftSummary([]).allInSync).toBe(false);
    expect(driftSummary([row("a"), row("b")])).toMatchObject({ allInSync: true, anyDrifted: false, anyUpdate: false });
    expect(driftSummary([row("a"), row("b", { update })]).allInSync).toBe(false);
  });

  it("lists what needs a person first, then by name, and leaves the rows as they were", () => {
    const rows = [row("b"), row("a"), row("z", { state: "drifted" }), row("c", { state: "unknown" })];
    expect(sortedDrift(rows).map((r) => r.cluster)).toEqual(["z", "c", "a", "b"]);
    expect(rows.map((r) => r.cluster)).toEqual(["b", "a", "z", "c"]);
  });

  it("names the file at the picked commit by its short sha, or by the sha's start when the list lacks it", () => {
    const history = [{ sha: "abcdef0123456789", short_sha: "abcdef01" }] as SpecCommit[];
    expect(fileHeading(null, history)).toBe("Flavor file");
    expect(fileHeading("abcdef0123456789", history)).toBe("Flavor at abcdef01");
    expect(fileHeading("9876543210fedcba", undefined)).toBe("Flavor at 98765432");
  });
});
