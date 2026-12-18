import { describe, expect, it } from "vitest";
import type { PolicyDocument, PolicyStatus } from "@/types";
import { documentOf, EMPTY_FORM, formOf, formProblems, limitEffect, mcesOver, replaceEffect, statusOf } from "./policies";

const LIMIT: PolicyDocument = {
  apiVersion: "wingman.io/v1",
  kind: "Policy",
  metadata: { name: "max-nodes-per-cluster", description: "At most 40" },
  spec: { limit: { measure: "cluster-nodes", max: 40 } },
};

const SWAP: PolicyDocument = {
  apiVersion: "wingman.io/v1",
  kind: "Policy",
  metadata: { name: "chrony-to-ntp" },
  spec: { replace: { machineConfig: { from: "chrony", to: "ntp" }, deadline: "2027-03-31" } },
};

const NETWORK: PolicyDocument = {
  apiVersion: "wingman.io/v1",
  kind: "Policy",
  metadata: { name: "generic-network" },
  spec: { replace: { networkConfig: { fromHardware: ["dell", "cisco"], toHardware: "generic" } } },
};

function status(policy: PolicyDocument | null, patch: Partial<PolicyStatus> = {}): PolicyStatus {
  return {
    name: policy?.metadata.name ?? "broken",
    kind: policy ? (policy.spec.limit ? "limit" : "replace") : null,
    summary: "",
    policy,
    last_commit_id: "c1",
    load_error: policy ? null : "the policy is not valid YAML",
    load_problems: [],
    problems: [],
    measured: 0,
    over: [],
    unmeasured: null,
    on_from: [],
    flavors: [],
    defaults: false,
    overdue: false,
    ...patch,
  };
}

const over = (name: string, count: number) => ({ name, site: "site1", mce: "mce-a", count });
const on = (cluster: string, flavor: string | null = null) => ({ cluster, site: "site1", mce: "mce-a", nodepools: ["np"], flavor });

describe("the policy form", () => {
  it("round-trips every kind through its document", () => {
    for (const doc of [LIMIT, SWAP, NETWORK]) expect(documentOf(formOf(doc))).toEqual(doc);
  });

  it("sends nothing until the form is complete, and says what is missing first", () => {
    expect(documentOf(EMPTY_FORM)).toBeNull();
    expect(formProblems({ ...EMPTY_FORM, name: "Bad_Name", max: "4" })).toEqual(["Name: lowercase letters, digits and '-'"]);
    expect(formProblems({ ...EMPTY_FORM, name: "n", max: "0" })).toEqual(["Maximum: a whole number, 1 to 100000"]);
    expect(formProblems({ ...EMPTY_FORM, name: "n", kind: "replace", from: "a", to: "a" })).toEqual(["From and To are the same config"]);
    const network = { ...EMPTY_FORM, name: "n", kind: "replace" as const, swap: "network-config" as const };
    expect(formProblems({ ...network, fromHardware: ["dell"], toHardware: "dell" })).toEqual(["dell is both replaced and replacing"]);
    expect(formProblems({ ...network, fromHardware: ["dell"], toHardware: "generic" })).toEqual([]);
  });

  it("leaves an empty description and deadline out of the file", () => {
    const doc = documentOf({ ...EMPTY_FORM, name: "n", kind: "replace", from: "a", to: "b", description: "  " });
    expect(doc).toEqual({ apiVersion: "wingman.io/v1", kind: "Policy", metadata: { name: "n" }, spec: { replace: { machineConfig: { from: "a", to: "b" } } } });
  });
});

describe("a policy's status in a few words", () => {
  it("says a limit's count over it, none, or that it was not measured", () => {
    expect(statusOf(status(LIMIT, { over: [over("a", 46)] }))).toEqual({ text: "1 over", tone: "warning" });
    expect(statusOf(status(LIMIT))).toEqual({ text: "none over", tone: "quiet" });
    expect(statusOf(status(LIMIT, { unmeasured: "server-scan down" }))).toEqual({ text: "unmeasured", tone: "unknown" });
  });

  it("says how many clusters a replacement still has, loud once overdue", () => {
    expect(statusOf(status(SWAP, { on_from: [on("a"), on("b")] }))).toEqual({ text: "2 clusters left", tone: "quiet" });
    expect(statusOf(status(SWAP, { on_from: [on("a")], overdue: true })).tone).toBe("warning");
    expect(statusOf(status(NETWORK, { on_from: [on("a")] })).text).toBe("1 cluster left");
    expect(statusOf(status(SWAP)).text).toBe("none left");
    expect(statusOf(status(null))).toEqual({ text: "does not load", tone: "warning" });
  });

  it("says a replacement nothing uses the old config of any more is done (ADR-0077)", () => {
    const done = { retirement: { done: true, files: ["mc-files/old.bu"] } };
    expect(statusOf(status(SWAP, done))).toEqual({ text: "done", tone: "done" });
    expect(statusOf(status(SWAP, { retirement: { done: false, files: [] }, on_from: [on("a")] })).text).toBe("1 cluster left");
  });
});

describe("the MCEs over a server limit", () => {
  it("keeps each MCE once, with the tightest maximum and every policy it is over", () => {
    const servers = (name: string, max: number, ...mces: string[]) =>
      status({ ...LIMIT, metadata: { name }, spec: { limit: { measure: "mce-servers", max } } }, { over: mces.map((m) => over(m, 23)) });
    const found = mcesOver([servers("a", 20, "mce-a"), servers("b", 10, "mce-a", "mce-b"), status(LIMIT, { over: [over("c", 46)] })]);
    expect([...found.keys()]).toEqual(["mce-a", "mce-b"]);
    expect(found.get("mce-a")).toEqual({ count: 23, max: 10, policies: ["a", "b"] });
  });
});

describe("the preview's sentence", () => {
  it("says who is over a limit today and that they are kept", () => {
    expect(limitEffect(status(LIMIT, { over: [over("a", 46), over("b", 41), over("c", 50)] }), 40, "cluster-nodes")).toBe(
      "3 clusters are over 40 today: kept, and they cannot grow."
    );
    expect(limitEffect(status(LIMIT, { over: [over("m", 23)] }), 20, "mce-servers")).toBe("1 MCE is over 20 today: kept, and it cannot grow.");
    expect(limitEffect(status(LIMIT), 40, "cluster-nodes")).toBe("No cluster is over 40 today.");
    expect(limitEffect(status(LIMIT, { unmeasured: "server-scan is down" }), 20, "mce-servers")).toBe("Not measured now: server-scan is down.");
  });

  it("says who still lists a replacement, and how many through a flavor", () => {
    expect(replaceEffect(status(SWAP))).toBe("No cluster lists it today: new ones get the replacement at once.");
    expect(replaceEffect(status(SWAP, { on_from: [on("a"), on("b", "gold")] }))).toBe(
      "2 clusters list it today (1 through its flavor): each swaps it with its next change that rolls the NodePool."
    );
  });
});
