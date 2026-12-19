import { describe, expect, it } from "vitest";
import type { SearchItem } from "./items";
import { matchScore, searchResults } from "./rank";

const item = (group: SearchItem["group"], label: string, extra: Partial<SearchItem> = {}): SearchItem => ({
  id: `${group}:${label}`,
  group,
  label,
  href: `/${group}/${label}`,
  ...extra,
});

const LARK = item("clusters", "ocp4-prod-lark-site1", { keywords: ["site1", "ocp4-prod-mce-site1-a"] });
const LARK2 = item("clusters", "ocp4-prod-lark-site2", { keywords: ["site2", "ocp4-prod-mce-site2-a"] });
const OWL = item("clusters", "ocp4-prod-owl-site1", { keywords: ["site1", "ocp4-prod-mce-site1-a"] });
const LARK_MR = item("approvals", "[Wingman/Day1] Update cluster ocp4-prod-lark-site1", { keywords: ["alice", "!12"] });
const CLUSTERS_PAGE = item("pages", "Clusters", { keywords: ["Platform"] });
const NEW_CLUSTER = item("actions", "New cluster", { keywords: ["create"] });
const GPU = item("flavors", "gpu-small", { hint: "v1.2.0" });

describe("matchScore", () => {
  it("ranks the whole name, its start, a word's start, then anywhere in it", () => {
    expect(matchScore(CLUSTERS_PAGE, "clusters")).toBe(100);
    expect(matchScore(CLUSTERS_PAGE, "clu")).toBe(80);
    expect(matchScore(LARK, "lark")).toBe(60);
    expect(matchScore(LARK, "site1")).toBe(60);
    expect(matchScore(LARK, "rod-la")).toBe(40);
  });

  it("is case blind and ignores the spaces around", () => {
    expect(matchScore(LARK, "  LARK ")).toBe(60);
  });

  it("finds every typed word in the name, in any order, above a keyword's match", () => {
    expect(matchScore(LARK, "site1 lark")).toBe(35);
    expect(matchScore(LARK, "mce-site1-a lark")).toBe(20);
    expect(matchScore(OWL, "alice")).toBe(0);
    expect(matchScore(LARK_MR, "alice")).toBe(20);
  });

  it("matches a half-typed long name's letters in order, from three letters", () => {
    expect(matchScore(LARK, "plk")).toBe(10);
    expect(matchScore(LARK, "pl")).toBe(0);
    expect(matchScore(LARK, "klp")).toBe(0);
    // A title's letters in order would match almost anything: `mce` in "[Wingman/Day1] Update cluster …"
    expect(matchScore(LARK_MR, "mce")).toBe(0);
  });

  it("is 0 for nothing typed and for no match", () => {
    expect(matchScore(LARK, "")).toBe(0);
    expect(matchScore(LARK, "falcon")).toBe(0);
  });
});

describe("searchResults", () => {
  const items = [NEW_CLUSTER, CLUSTERS_PAGE, LARK, LARK2, OWL, GPU, LARK_MR];

  it("before typing: the items last opened, then the actions and the pages, nothing twice", () => {
    const groups = searchResults(items, "  ", [OWL.id, CLUSTERS_PAGE.id, "cluster:gone"]);
    expect(groups.map((g) => [g.label, g.items.map((i) => i.label)])).toEqual([
      ["Recent", ["ocp4-prod-owl-site1", "Clusters"]],
      ["Actions", ["New cluster"]],
    ]);
  });

  it("before typing with nothing opened yet: the actions and the pages", () => {
    expect(searchResults(items, "", []).map((g) => g.id)).toEqual(["actions", "pages"]);
  });

  it("while typing: each group's matches best first, the group with the best match first", () => {
    const groups = searchResults(items, "lark", []);
    expect(groups.map((g) => g.label)).toEqual(["Clusters", "Pending MRs"]);
    expect(groups[0].items.map((i) => i.label)).toEqual(["ocp4-prod-lark-site1", "ocp4-prod-lark-site2"]);
    expect(groups[1].items).toEqual([LARK_MR]);
  });

  it("puts a recent item first among its equals, never above a better match", () => {
    expect(searchResults(items, "lark", [LARK2.id])[0].items.map((i) => i.label)).toEqual([
      "ocp4-prod-lark-site2",
      "ocp4-prod-lark-site1",
    ]);
    // "clu" starts the page's name (80) and one word of the action's (60): the recent action stays below
    const groups = searchResults(items, "clu", [NEW_CLUSTER.id]);
    expect(groups.map((g) => g.id)).toEqual(["pages", "actions", "approvals"]);
  });

  it("keeps a group's order fixed among groups whose best match is equal", () => {
    const groups = searchResults([GPU, item("addons", "gpu-operator"), item("clusters", "gpu-cluster")], "gpu", []);
    expect(groups.map((g) => g.id)).toEqual(["clusters", "flavors", "addons"]);
  });

  it("lists a group's best six and says how many more", () => {
    const many = Array.from({ length: 9 }, (_, i) => item("clusters", `ocp4-prod-bird${i}-site1`));
    const [clusters] = searchResults(many, "bird", []);
    expect(clusters.items).toHaveLength(6);
    expect(clusters.more).toBe(3);
  });

  it("is empty when nothing matches", () => {
    expect(searchResults(items, "falcon", [])).toEqual([]);
  });
});
