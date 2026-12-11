import { describe, expect, it } from "vitest";
import type { MRDetail } from "@/types";
import { approvalsMatching, UNFILTERED } from "./model";

function mr(iid: number, repo: MRDetail["repo"], extra: Partial<MRDetail> = {}): MRDetail {
  return {
    iid, project_id: 7, title: `Change ${iid}`, description: "", author: { username: "bob", name: "", avatar_url: null },
    state: "opened", created_at: "2026-11-07T10:00:00+00:00", updated_at: "2026-11-07T10:00:00+00:00", web_url: "",
    source_branch: "b", target_branch: "main", labels: ["wingman"], repo, has_conflicts: false, sha: "0", ...extra,
  };
}

const MRS = [
  mr(1, "day1", { title: "Create cluster ocp4-prod-LYNX-site1" }),
  mr(2, "specs", { author: { username: "Alice", name: "", avatar_url: null } }),
  mr(3, "day2", { team: "redbull" }),
  mr(4, "day2", { team: "bluebird", labels: ["wingman", "flavor-rollout"] }),
];

const found = (filters: Partial<typeof UNFILTERED>) => approvalsMatching(MRS, { ...UNFILTERED, ...filters }).map((m) => m.iid);

describe("the merge requests waiting for a review", () => {
  it("are all there unfiltered, in their order", () => {
    expect(found({})).toEqual([1, 2, 3, 4]);
  });

  it("are the repo's", () => {
    expect(found({ repo: "day2" })).toEqual([3, 4]);
    expect(found({ repo: "specs" })).toEqual([2]);
  });

  it("are found by title, author, team or label, whatever the case", () => {
    expect(found({ search: "lynx" })).toEqual([1]);
    expect(found({ search: "alice" })).toEqual([2]);
    expect(found({ search: "RedBull" })).toEqual([3]);
    expect(found({ search: "rollout" })).toEqual([4]);
    expect(found({ search: "rollout", repo: "day1" })).toEqual([]);
  });

  it("are all there for a search of blanks", () => {
    expect(found({ search: "   " })).toEqual([1, 2, 3, 4]);
  });
});
