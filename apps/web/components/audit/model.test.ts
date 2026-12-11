import { describe, expect, it } from "vitest";
import type { CommitRecord, MRDetail } from "@/types";
import { commitsMatching, mrsMatching, UNFILTERED } from "./model";

function commit(id: string, repo: CommitRecord["repo"], extra: Partial<CommitRecord> = {}): CommitRecord {
  return {
    id, short_id: id.slice(0, 8), title: `Update ${id}`, author_name: "alice", author_email: "alice@example.com",
    authored_date: "2026-11-07T10:00:00+00:00", message: "", web_url: "", repo, ...extra,
  };
}

function mr(iid: number, repo: MRDetail["repo"], state: MRDetail["state"], extra: Partial<MRDetail> = {}): MRDetail {
  return {
    iid, project_id: 7, title: `Change ${iid}`, description: "", author: { username: "bob", name: "", avatar_url: null },
    state, created_at: "2026-11-07T10:00:00+00:00", updated_at: "2026-11-07T10:00:00+00:00", web_url: "",
    source_branch: "b", target_branch: "main", labels: ["wingman"], repo, has_conflicts: false, sha: "0", ...extra,
  };
}

const COMMITS = [
  commit("a1a1a1a1a1", "day1"),
  commit("b2b2b2b2b2", "specs", { title: "Flavor LYNX v2" }),
  commit("c3c3c3c3c3", "day2", { team: "redbull", author_name: "Carol" }),
];

const MRS = [
  mr(1, "day1", "opened"),
  mr(2, "specs", "merged", { title: "Flavor lynx" }),
  mr(3, "day2", "closed", { team: "redbull" }),
  mr(4, "day2", "merged", { team: "bluebird", labels: ["lynx"] }),
];

const ids = (list: readonly CommitRecord[]) => list.map((c) => c.id);
const iids = (list: readonly MRDetail[]) => list.map((m) => m.iid);

describe("the commits", () => {
  it("are all there unfiltered, in their order", () => {
    expect(ids(commitsMatching(COMMITS, UNFILTERED))).toEqual(ids(COMMITS));
  });

  it("are the repo's", () => {
    expect(ids(commitsMatching(COMMITS, { ...UNFILTERED, repo: "specs" }))).toEqual(["b2b2b2b2b2"]);
  });

  it("are found by title, author, short id or team, whatever the case", () => {
    const found = (search: string) => ids(commitsMatching(COMMITS, { ...UNFILTERED, search }));
    expect(found("lynx")).toEqual(["b2b2b2b2b2"]);
    expect(found("CAROL")).toEqual(["c3c3c3c3c3"]);
    expect(found("a1a1a1a1")).toEqual(["a1a1a1a1a1"]);
    expect(found("redbull")).toEqual(["c3c3c3c3c3"]);
    expect(found("  ")).toEqual(ids(COMMITS));
  });

  it("ignore the merge request state", () => {
    expect(ids(commitsMatching(COMMITS, { ...UNFILTERED, mrState: "merged" }))).toEqual(ids(COMMITS));
  });
});

describe("the merge requests", () => {
  it("are the repo's and the state's", () => {
    expect(iids(mrsMatching(MRS, { ...UNFILTERED, repo: "day2" }))).toEqual([3, 4]);
    expect(iids(mrsMatching(MRS, { ...UNFILTERED, mrState: "merged" }))).toEqual([2, 4]);
    expect(iids(mrsMatching(MRS, { ...UNFILTERED, repo: "day2", mrState: "merged" }))).toEqual([4]);
  });

  it("are found by title, author or team, not by label", () => {
    const found = (search: string) => iids(mrsMatching(MRS, { ...UNFILTERED, search }));
    expect(found("lynx")).toEqual([2]);
    expect(found("Bob")).toEqual([1, 2, 3, 4]);
    expect(found("bluebird")).toEqual([4]);
  });
});
