import { describe, expect, it } from "vitest";
import type { Freeze, FreezeBoard } from "@/types";
import {
  blockingFreeze,
  blockingPaths,
  covers,
  destinationTarget,
  draftProblems,
  freezeDocument,
  freezeName,
  frozenHint,
  PLATFORM,
  readOnlyBlock,
  scopeText,
  targetOf,
  toUtc,
} from "./freezes";

const freeze = (over: Partial<Freeze> = {}): Freeze => ({
  name: "freeze-x",
  reason: "Incident",
  state: "active",
  starts: null,
  started_at: null,
  until: "2026-12-31T18:00:00Z",
  whole_platform: false,
  sites: [],
  mces: [],
  opened_by: "alice",
  approved_at: null,
  last_commit_id: null,
  ...over,
});

const board = (...freezes: Freeze[]): FreezeBoard => ({ now: "2026-12-19T10:00:00Z", freezes, pending: [] });
const UTC = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

describe("the scope rule (ADR-0079)", () => {
  it("a whole-platform freeze covers everything, a scoped one its sites and MCEs only", () => {
    const whole = freeze({ whole_platform: true });
    expect([PLATFORM, { site: "site1" }, { site: "site1", mce: "m-a" }].every((t) => covers(whole, t))).toBe(true);
    const site2 = freeze({ sites: ["site2"] });
    expect(covers(site2, { site: "site2", mce: "m-b" })).toBe(true);
    expect(covers(site2, { site: "site1", mce: "m-a" })).toBe(false);
    expect(covers(site2, PLATFORM)).toBe(false);
    const mce = freeze({ mces: ["m-a"] });
    expect(covers(mce, { site: "site1", mce: "m-a" })).toBe(true);
    expect(covers(freeze({ mces: null, sites: [] }), { site: "site1", mce: "m-a" })).toBe(false);
  });

  it("only an active freeze blocks, the one ending last first", () => {
    const soon = freeze({ name: "freeze-a", whole_platform: true, until: "2026-12-20T00:00:00Z" });
    const later = freeze({ name: "freeze-b", sites: ["site1"], until: "2026-12-30T00:00:00Z" });
    const upcoming = freeze({ name: "freeze-c", whole_platform: true, state: "upcoming" });
    expect(blockingFreeze(board(soon, later, upcoming), { site: "site1" })?.name).toBe("freeze-b");
    expect(blockingFreeze(board(soon, later), { site: "site2" })?.name).toBe("freeze-a");
    expect(blockingFreeze(board(upcoming), PLATFORM)).toBeNull();
    expect(blockingFreeze(undefined, PLATFORM)).toBeNull();
  });

  it("reads a file's target as the services do, and never a freeze's own file", () => {
    expect(targetOf("sites/site1/mces/m-a/hostedClusters/c.yaml")).toEqual({ site: "site1", mce: "m-a" });
    expect(targetOf("sites/site1/prod/mces/m-a/c/bmhgen/values.yaml")).toEqual({ site: "site1", mce: "m-a" });
    expect(targetOf("sites/site2/prep/upi/rom/values.yaml")).toEqual({ site: "site2" });
    expect(targetOf("specs/agent.yaml")).toEqual(PLATFORM);
    expect(destinationTarget("hosted:site1:prod:m-a:ocp4-prod-herzi-site1")).toEqual({ site: "site1", mce: "m-a" });
    expect(destinationTarget("mce:site1:prod:m-a")).toEqual({ site: "site1", mce: "m-a" });
    expect(destinationTarget("upi:site2:prep:ocp4-rom-site2")).toEqual({ site: "site2" });
    const whole = board(freeze({ whole_platform: true }));
    expect(blockingPaths(whole, ["policies/freeze-holidays.yaml"])).toBeNull();
    expect(blockingPaths(whole, ["policies/max-nodes.yaml"])?.name).toBe("freeze-x");
  });
});

describe("in words", () => {
  it("says where it holds and until when", () => {
    expect(scopeText(freeze({ whole_platform: true }))).toBe("whole platform");
    expect(scopeText(freeze({ sites: ["site2"], mces: ["m-a"] }))).toBe("site2 · m-a");
    expect(scopeText(freeze({ sites: [], mces: null }))).toBe("some MCEs");
    expect(frozenHint(freeze(), UTC)).toBe("Changes frozen until Dec 31, 18:00 · Incident");
  });

  it("holds every write the same way while another network is shown read-only (ADR-0081)", () => {
    const block = readOnlyBlock("network2");
    expect(frozenHint(block, UTC)).toBe("network2 is read-only here");
    expect(blockingFreeze({ now: "", freezes: [block], pending: null }, PLATFORM)).toBe(block);
  });
});

describe("the dialog's document", () => {
  const now = new Date("2026-12-19T10:00:30Z");

  it("names the freeze by its UTC minute and stores times in UTC", () => {
    expect(freezeName(now)).toBe("freeze-20261219-1000");
    expect(toUtc("2026-12-21T18:00")).toBe(new Date("2026-12-21T18:00").toISOString().replace(".000Z", "Z"));
    const doc = freezeDocument({ reason: " Incident ", until: "2026-12-21T18:00", from: null, sites: [], mces: [] }, now);
    expect(doc.metadata.name).toBe("freeze-20261219-1000");
    expect(doc.spec.freeze).toEqual({ reason: "Incident", until: toUtc("2026-12-21T18:00") });
    const scoped = freezeDocument({ reason: "x", until: "2026-12-21T18:00", from: "2026-12-20T08:00", sites: ["site2"], mces: [] }, now);
    expect(scoped.spec.freeze?.scope).toEqual({ sites: ["site2"], mces: [] });
    expect(scoped.spec.freeze?.from).toBe(toUtc("2026-12-20T08:00"));
  });

  it("asks for a reason and an end ahead, after the start", () => {
    expect(draftProblems({ reason: "", until: "", from: null, sites: [], mces: [] }, now)).toEqual(["Say why", "Pick when it ends"]);
    expect(draftProblems({ reason: "x", until: "2020-01-01T00:00", from: null, sites: [], mces: [] }, now)).toEqual(["It must end in the future"]);
    expect(draftProblems({ reason: "x", until: "2027-01-01T00:00", from: "2027-02-01T00:00", sites: [], mces: [] }, now)).toEqual(["It must end after it starts"]);
    expect(draftProblems({ reason: "x", until: "2027-01-01T00:00", from: null, sites: [], mces: [] }, now)).toEqual([]);
  });
});
