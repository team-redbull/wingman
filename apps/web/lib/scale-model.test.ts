import { describe, expect, it } from "vitest";
import {
  busyReason,
  changeWords,
  currentOf,
  directionOf,
  failureHint,
  liveCardsOf,
  nodepoolBlock,
  phaseWords,
  replicasOf,
  runTarget,
  startBody,
  stateWord,
  stepped,
  typedReplicas,
} from "./scale-model";
import type { ClusterNodes, ScaleNodePool, ScaleRun } from "@/types";

const run = (overrides: Partial<ScaleRun> = {}): ScaleRun => ({
  workflow_id: "update-nodepool-ocp4-prod-lark-site1",
  status: "running",
  phase: "scaling-down",
  direction: "down",
  child: null,
  result: null,
  error: null,
  error_type: null,
  ...overrides,
});

const pool = (overrides: Partial<ScaleNodePool> = {}): ScaleNodePool => ({
  index: 0,
  name: "prod-lark-site1-dell-r660",
  infra_env: "dell-r660",
  replicas: 3,
  locked_by: null,
  locked_replicas: null,
  unnamed: null,
  scale_down_policy: null,
  ...overrides,
});

describe("phaseWords", () => {
  it("humanizes the workflow's phase, and its child's while the child has one", () => {
    expect(phaseWords(run({ child: null }))).toBe("Scaling down");
    const child = { workflow_id: "scale-down-nodepool-x", status: "running", phase: "marking-machines", error: null };
    expect(phaseWords(run({ child }))).toBe("Scaling down · Marking machines");
  });

  it("shows a phase it has never seen in words, and Starting before the first", () => {
    expect(phaseWords(run({ phase: "waiting-for-quorum" }))).toBe("Waiting for quorum");
    expect(phaseWords(run({ phase: null }))).toBe("Starting");
  });

  it("names Argo CD in words", () => {
    expect(phaseWords(run({ phase: "syncing-argo" }))).toBe("Syncing Argo CD");
    expect(phaseWords(run({ phase: "argo_sync" }))).toBe("Argo CD sync");
    expect(phaseWords(run({ phase: "SYNCING_ARGO" }))).toBe("Syncing Argo CD");
    expect(phaseWords(run({ phase: "argocd-refresh" }))).toBe("Argocd refresh");
  });

  it("drops a child that completed", () => {
    const child = { workflow_id: "scale-up-nodepool-x", status: "completed", phase: "completed", error: null };
    expect(phaseWords(run({ phase: "scaling-up", child }))).toBe("Scaling up");
  });
});

describe("stateWord", () => {
  it("is the phase while it runs, the status once it closed", () => {
    expect(stateWord(run({ phase: "planning" }))).toBe("Planning");
    expect(stateWord(run({ status: "failed", phase: "planning" }))).toBe("Failed");
    expect(stateWord(run({ status: "timed_out" }))).toBe("Timed out");
  });
});

describe("busyReason", () => {
  it("waits for a scale run first, then an open upgrade, else nothing", () => {
    expect(busyReason(true, true)).toMatch(/update-nodepool run of this cluster is running/);
    expect(busyReason(false, true)).toMatch(/upgrade-cluster run of this cluster is open/);
    expect(busyReason(false, false)).toBeNull();
  });
});

describe("what can be scaled", () => {
  it("refuses an unnamed NodePool by name, and one whose replicas are not a number", () => {
    expect(nodepoolBlock(pool())).toBeNull();
    expect(nodepoolBlock(pool({ name: null, unnamed: "nodepool[2] has neither name nor infraEnvName" }))).toBe(
      "nodepool[2] has neither name nor infraEnvName"
    );
    expect(nodepoolBlock(pool({ replicas: null }))).toBe("Its replicas in the day1 file are not a number.");
  });

  it("never holds a NodePool for its flavor: a flavor sets no replicas (3.75.0)", () => {
    // An older day1's answer may still carry a lock: nothing is held by it
    expect(nodepoolBlock(pool({ locked_by: "agent-standard", locked_replicas: 5 }))).toBeNull();
  });
});

describe("the start", () => {
  it("sends one NodePool and its replicas, nothing else", () => {
    expect(startBody("prod-lark-site1-dell-r660", 0)).toStrictEqual({ nodepool: "prod-lark-site1-dell-r660", replicas: 0 });
    expect(startBody("prod-lark-site1-dell-r660", 12)).toStrictEqual({ nodepool: "prod-lark-site1-dell-r660", replicas: 12 });
  });

  it("waits for a NodePool and a whole number from 0", () => {
    expect(startBody(null, 3)).toBeNull();
    expect(startBody("p", NaN)).toBeNull();
    expect(startBody("p", -1)).toBeNull();
    expect(startBody("p", 2.5)).toBeNull();
    expect(replicasOf(501)).toBeNull();
  });

  it("knows where the NodePool is now and which way it goes, never the plan", () => {
    const pools = [pool({ replicas: 3 })];
    expect(currentOf("prod-lark-site1-dell-r660", pools)).toBe(3);
    expect(currentOf("prod-lark-site1-other", pools)).toBeNull();
    expect(currentOf(null, pools)).toBeNull();
    expect(directionOf(9, 12)).toBe("up");
    expect(directionOf(9, 8)).toBe("down");
    expect(directionOf(9, 9)).toBe("none");
    expect(directionOf(null, 9)).toBeNull();
  });
});

describe("a run's target and failure", () => {
  it("is its NodePool, or the kind of a run recorded by kind before 2026-11-18", () => {
    expect(runTarget({ infra_env_kind: null, nodepool: "lark-zone-a" })).toBe("NodePool lark-zone-a");
    expect(runTarget({ infra_env_kind: "dell-r660-zone", nodepool: null })).toBe("kind dell-r660-zone");
    expect(runTarget({ infra_env_kind: null, nodepool: null })).toBeNull();
    expect(runTarget(null)).toBeNull();
  });

  it("explains named servers a scale-down could not remove, and nothing else", () => {
    expect(failureHint("ScaleDownServersInvalidError")).toMatch(/^The servers named to leave cannot be the ones/);
    expect(failureHint("ScaleDownServersInvalidError")).toMatch(/Nothing was marked or written\.$/);
    expect(failureHint("ArgoSyncRefusedError", "no Machine of NodePool x is server y")).toBeNull();
    expect(failureHint(null)).toBeNull();
  });

  it("says which way named servers were refused, by the workflow's words", () => {
    const why = (error: string) => failureHint("ScaleDownServersInvalidError", error);
    expect(why("the server-lifecycle-worker on MCE m predates `server_names`: it does not say")).toMatch(/older than named servers/);
    expect(why("NodePool p: Machine m (server unknown) is unhealthy for CAPI, which in OpenShift 4.18")).toMatch(
      /would take an unhealthy machine you did not pick/
    );
    expect(why("more than one Machine of NodePool p is server s (m1, m2)")).toMatch(/Two machines of the NodePool are the same server/);
    expect(why("no Machine of NodePool p is server ocp-x; its servers are a (m1)")).toMatch(/is not a machine of the NodePool now/);
    expect(why("`server_names` names ocp-a more than once.")).toBe("A server was picked twice. Nothing was marked or written.");
    expect(why("p goes from 3 to 1, so 2 server(s) leave; `server_names` names 1 (a). Name exactly the servers that leave")).toBe(
      "The servers picked are not as many as the scale-down removes. Nothing was marked or written."
    );
  });

  it("sends named servers only when there are some, else a run's policy, never both", () => {
    const named = { nodepool: "p", replicas: 1, server_names: ["ocp-a", "ocp-b"] };
    expect(startBody("p", 1, { server_names: ["ocp-a", "ocp-b"] })).toStrictEqual(named);
    expect(startBody("p", 1, { server_names: [] })).toStrictEqual({ nodepool: "p", replicas: 1 });
    expect(startBody("p", 1, { scale_down_policy: "least-utilized" })).toStrictEqual({
      nodepool: "p", replicas: 1, scale_down_policy: "least-utilized",
    });
    expect(startBody("p", 1, { server_names: ["ocp-a", "ocp-b"], scale_down_policy: "fewest-pods" })).toStrictEqual(named);
  });
});

describe("a stepper's number", () => {
  it("reads only the digits typed, and nothing as NaN", () => {
    expect(typedReplicas("12")).toBe(12);
    expect(typedReplicas(" 0 7x")).toBe(7);
    expect(typedReplicas("")).toBeNaN();
    expect(typedReplicas("-")).toBeNaN();
  });

  it("steps by one from the value shown, from 0 to the most", () => {
    expect(stepped(3, 1)).toBe(4);
    expect(stepped(0, -1)).toBe(0);
    expect(stepped(NaN, 1)).toBe(1);
    expect(stepped(500, 1)).toBe(500);
    expect(stepped(900, -1)).toBe(500);
  });

  it("says a change with its difference", () => {
    expect(changeWords(2, 3)).toBe("2 → 3 (+1)");
    expect(changeWords(4, 1)).toBe("4 → 1 (\u22123)");
    expect(changeWords(3, 3)).toBe("3 → 3");
    expect(changeWords(null, 3)).toBe("— → 3");
  });
});

describe("the cards the Nodes tab shows", () => {
  const nodes = (names: string[]) => ({ off: false, data: { node_pools: names.map((name) => ({ name })) } as unknown as ClusterNodes }) as const;

  it("are the MCE's NodePools by name, or none when it lists none or live status is off", () => {
    expect(liveCardsOf(nodes(["a", "b"]), true)).toEqual(new Set(["a", "b"]));
    expect(liveCardsOf(nodes([]), true)).toBe("none");
    expect(liveCardsOf({ off: true, detail: "Live cluster status is disabled." }, true)).toBe("none");
  });

  it("load only until the first read settles: a read again after a failure keeps the rows", () => {
    expect(liveCardsOf(undefined, false)).toBe("loading");
    // Failed, then read again (Retry): React Query shows it pending with no error, but it has settled once
    expect(liveCardsOf(undefined, true)).toBe("none");
  });
});
