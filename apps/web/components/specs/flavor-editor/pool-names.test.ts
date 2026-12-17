import { describe, expect, it } from "vitest";
import { addNodepool, newDraft, setNodepoolValue } from "./model";
import { nameIssues, poolName, poolNameProblem } from "./pool-names";

const named = (...names: (string | undefined)[]) => {
  let draft = newDraft([]);
  for (let i = 1; i < names.length; i++) draft = addNodepool(draft, []);
  names.forEach((name, i) => {
    draft = setNodepoolValue(draft, i, "name_suffix", name);
  });
  return draft;
};

describe("a flavor's nodepool names (ADR-0075)", () => {
  it("needs a name on every nodepool", () => {
    const draft = named(undefined);
    expect(poolName(draft, 0)).toBe("");
    expect(poolNameProblem(draft, 0)).toMatch(/^Give the nodepool a name/);
    expect(nameIssues(draft)).toEqual([{ path: "nodepools[0].name_suffix", message: expect.stringMatching(/name, like primary/) }]);
  });

  it("takes a DNS label's end, unique in the flavor", () => {
    expect(nameIssues(named("primary", "replicas"))).toEqual([]);
    expect(poolNameProblem(named("Primary"), 0)).toMatch(/Lowercase letters/);
    expect(poolNameProblem(named("primary", "primary"), 1)).toBe("Nodepool 1 is named primary already: each nodepool has its own name");
    expect(poolNameProblem(named("primary", "primary"), 0)).toBeNull();
  });
});
