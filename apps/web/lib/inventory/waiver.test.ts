import { describe, expect, it } from "vitest";
import type { Candidate } from "@/types/inventory";
import { groupCandidates, hiddenAt, keptAt, listedAt, maxHealthNote, needsFixChosen, pickable, totalSum, withMaxHealth } from "./waiver";

const candidate = (name: string, overrides: Partial<Candidate> = {}): Candidate => ({
  id: `srv_${name}`, name, vendor: "dell", model: "PowerEdge R650", health: "HEALTHY", lock: null,
  offered: true, why_not: null, ready: true, health_problems: [], max_health: "HEALTHY", ...overrides,
});
const sick = (name: string) =>
  candidate(name, { health: "CRITICAL", ready: false, health_problems: ["health CRITICAL"], max_health: "CRITICAL" });
const warning = (name: string) =>
  candidate(name, { health: "WARNING", ready: false, health_problems: ["health WARNING"], max_health: "WARNING" });
const unreachable = (name: string) =>
  candidate(name, { health: "MAJOR", ready: false, health_problems: ["health MAJOR", "BMC unreachable"], max_health: null });
const locked = (name: string) =>
  candidate(name, { offered: false, ready: false, why_not: "locked by add-server-to-mce", max_health: null });

describe("a pool's servers", () => {
  it("are listed ready, then needing a fix, then not offered, keeping day1's order and leaving empty groups out", () => {
    const groups = groupCandidates([locked("l"), candidate("a"), sick("s"), candidate("b")]);
    expect(groups.map((g) => [g.group.label, g.candidates.map((c) => c.name)])).toEqual([
      ["Ready", ["a", "b"]],
      ["Needs fix", ["s"]],
      ["Not offered", ["l"]],
    ]);
    expect(groupCandidates([candidate("a")]).map((g) => g.group.group)).toEqual(["ready"]);
    expect(groupCandidates([])).toEqual([]);
  });

  it("a locked server that is also unhealthy is not offered, never 'needs a fix'", () => {
    const both = candidate("x", { offered: false, ready: false, why_not: "in maintenance", health_problems: ["health CRITICAL"], max_health: null });
    expect(groupCandidates([both]).map((g) => g.group.group)).toEqual(["not-offered"]);
    expect(needsFixChosen(["x"], [both])).toEqual([]);
  });
});

describe("max_health", () => {
  it("is asked for exactly the chosen servers that need a fix, in the order chosen", () => {
    const list = [candidate("a"), sick("s1"), sick("s2"), locked("l")];
    expect(needsFixChosen(["s2", "a", "s1", "gone"], list).map((c) => c.name)).toEqual(["s2", "s1"]);
    expect(needsFixChosen(["a"], list)).toEqual([]);
    expect(needsFixChosen(["s1"], undefined)).toEqual([]);
  });

  it("is added below HEALTHY to a named install and a pool draw alike, never at HEALTHY", () => {
    expect(withMaxHealth({ server_names: ["s1"] }, "MAJOR")).toEqual({ server_names: ["s1"], max_health: "MAJOR" });
    expect(withMaxHealth({ count: 2 }, "CRITICAL")).toEqual({ count: 2, max_health: "CRITICAL" });
    expect(withMaxHealth({ server_names: ["a"] }, "HEALTHY")).toEqual({ server_names: ["a"] });
    expect(withMaxHealth({ count: 2 }, "HEALTHY")).toEqual({ count: 2 });
  });

  it("lets a server be checked only when its tier is within it", () => {
    expect([pickable(candidate("a"), "HEALTHY"), pickable(warning("w"), "HEALTHY"), pickable(warning("w"), "WARNING")]).toEqual([true, false, true]);
    expect([pickable(sick("s"), "MAJOR"), pickable(sick("s"), "CRITICAL")]).toEqual([false, true]);
  });

  it("no tier takes a server whose BMC is unreachable: it needs a fix and cannot be picked", () => {
    expect(groupCandidates([unreachable("u")]).map((g) => g.group.group)).toEqual(["needs-fix"]);
    expect([pickable(unreachable("u"), "CRITICAL"), pickable(sick("s"), "CRITICAL"), pickable(locked("l"), "CRITICAL")]).toEqual([false, true, false]);
  });

  it("filters Choose servers: ready always, a server that needs a fix within it, one not offered with why, none no level installs", () => {
    const list = [candidate("a"), warning("w"), sick("s"), unreachable("u"), locked("l")];
    expect(list.filter((c) => listedAt(c, "HEALTHY")).map((c) => c.name)).toEqual(["a", "l"]);
    expect(list.filter((c) => listedAt(c, "WARNING")).map((c) => c.name)).toEqual(["a", "w", "l"]);
    expect(list.filter((c) => listedAt(c, "CRITICAL")).map((c) => c.name)).toEqual(["a", "w", "s", "l"]);
    expect(hiddenAt(list, "HEALTHY")).toEqual({ worse: 2, fixFirst: 1 });
    expect(hiddenAt(list, "CRITICAL")).toEqual({ worse: 0, fixFirst: 1 });
  });

  it("lowered, keeps only the chosen servers it still takes, and a name the list lacks", () => {
    const list = [candidate("a"), warning("w"), sick("s")];
    expect(keptAt(["s", "a", "w", "gone"], list, "WARNING")).toEqual(["a", "w", "gone"]);
    expect(keptAt(["s", "a"], list, "HEALTHY")).toEqual(["a"]);
    expect(keptAt(["s"], undefined, "HEALTHY")).toEqual(["s"]);
  });

  it("says what it does on each tab", () => {
    expect(maxHealthNote("HEALTHY", "count")).toBe("Each run takes a HEALTHY server only.");
    expect(maxHealthNote("MAJOR", "count")).toContain("the best server it finds: HEALTHY, else WARNING, else MAJOR.");
    expect(maxHealthNote("MAJOR", "named")).toContain("Servers down to MAJOR are listed.");
    expect(maxHealthNote("HEALTHY", "named")).toBe("Only ready servers are listed: raise it to list those that need a fix.");
    expect(maxHealthNote("WARNING", "named")).toContain("the network must be HEALTHY and the BMC reachable");
  });
});

describe("a total", () => {
  it("says the sum behind it", () => {
    expect(totalSum({ available: 2, ready: 1, needs_fix: 1 })).toBe("2 available + 1 ready + 1 needs a fix");
    expect(totalSum({ available: 4, ready: null, needs_fix: null })).toBe("4 available + 0 ready + 0 need a fix");
  });
});
