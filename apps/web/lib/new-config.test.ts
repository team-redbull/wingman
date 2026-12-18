import { describe, expect, it } from "vitest";
import type { NewConfigCheck } from "@/types";
import { canSave, nameProblem, RULES, starterButane } from "./new-config";

const kept: NewConfigCheck = {
  path: "mc-files/worker-sctp.bu",
  name_problems: [],
  taken: null,
  checks: RULES.map(({ rule }) => ({ rule, ok: true, detail: null })),
};

describe("New machine config (ADR-0077's amendment)", () => {
  it("starts from a worker MachineConfig whose version is the placeholder, named after the config", () => {
    expect(starterButane("worker-sctp")).toBe(
      [
        "variant: openshift",
        "version: {OPENSHIFT_VERSION}",
        "metadata:",
        "  name: 99-worker-sctp",
        "  labels:",
        "    machineconfiguration.openshift.io/role: worker",
        "",
      ].join("\n")
    );
    expect(starterButane("")).toContain("name: 99-<name>");
  });

  it("checks a name quickly before day1 answers", () => {
    expect(nameProblem("")).toBeNull();
    expect(nameProblem("worker-sctp.v2")).toBeNull();
    expect(nameProblem("Worker_SCTP")).toBe("Lowercase letters, digits, '-' and '.'");
    expect(nameProblem("-x")).not.toBeNull();
  });

  it("saves only a free name whose Butane keeps every rule", () => {
    expect(canSave(kept)).toBe(true);
    expect(canSave(undefined)).toBe(false);
    expect(canSave({ ...kept, taken: "mc-files/worker-sctp.bu" })).toBe(false);
    expect(canSave({ ...kept, path: null, name_problems: ["no"] })).toBe(false);
    const numbered = kept.checks.map((c) => (c.rule === "version" ? { ...c, ok: false, detail: "version is 4.18" } : c));
    expect(canSave({ ...kept, checks: numbered })).toBe(false);
    const unchecked = kept.checks.map((c) => (c.rule === "yaml" ? c : { ...c, ok: null }));
    expect(canSave({ ...kept, checks: unchecked })).toBe(false);
  });
});
