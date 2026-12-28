import { describe, expect, it } from "vitest";
import type { MceRun, OwnNode } from "@/types";
import { joiningRuns, nodesSummary } from "./mce-nodes";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const MCE = "ocp4-prod-mce-site1-a";
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const node = (name: string, state: OwnNode["state"] = "ready"): OwnNode => ({ name, role: "worker", state, pods: 0, allocatable_pods: 250 });
const run = (server: string, overrides: Partial<MceRun> = {}): MceRun => ({
  workflow_id: `add-server-to-upi-${MCE}_${server}`, kind: "add_node", mce: MCE, server_name: server, status: "running", phase: "booting", error: null,
  requested_by: "alice", merge_request_url: null, started_at: ago(30), closed_at: null, ...overrides,
});
const servers = (runs: MceRun[], nodes: OwnNode[] = []) => joiningRuns(runs, MCE, nodes, NOW).map((r) => [r.server_name, r.status]);

describe("the servers on their way into an MCE", () => {
  it("are this MCE's own, never another's nor a create", () => {
    expect(servers([run("a"), run("b", { mce: "ocp4-prod-mce-site1-b" }), run("c", { kind: "create", server_name: null })])).toEqual([["a", "running"]]);
  });

  it("stay a day after they end, until the server is a node", () => {
    const ended = [
      run("failed", { status: "failed", closed_at: ago(60) }),
      run("done", { status: "completed", closed_at: ago(2) }),
      run("old", { status: "failed", started_at: ago(26 * 60), closed_at: ago(25 * 60) }),
    ];
    expect(servers(ended)).toEqual([["failed", "failed"], ["done", "completed"]]);
    expect(servers(ended, [node("done")])).toEqual([["failed", "failed"]]);
  });

  it("show a server's newest run: one started again replaces the one that failed", () => {
    expect(servers([run("a", { status: "failed", started_at: ago(300), closed_at: ago(200) }), run("a", { started_at: ago(5) })])).toEqual([["a", "running"]]);
  });
});

describe("how many nodes there are", () => {
  it("says how many are ready when the MCE itself was read, a cordoned one among them", () => {
    expect(nodesSummary({ source: "hub", nodes: [node("a"), node("b", "cordoned")] })).toBe("2, all ready");
    expect(nodesSummary({ source: "hub", nodes: [node("a"), node("b", "not-ready")] })).toBe("1 of 2 ready");
    expect(nodesSummary({ source: "hub", nodes: [] })).toBe("0");
  });

  it("claims no state for server-scan's", () => {
    expect(nodesSummary({ source: "server-scan", nodes: [node("a", null)] })).toBe("1");
  });
});
