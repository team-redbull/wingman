import { describe, expect, it } from "vitest";
import type { ClusterStatus, Mce, MRDetail, SpecEntry } from "@/types";
import type { CatalogEntry } from "@/types/day2";
import { searchItems, type SearchSources } from "./items";
import { RECENT_STORAGE_KEY, readRecent, rememberRecent } from "./recent";

const cluster = (name: string, extra: Partial<ClusterStatus> = {}) =>
  ({ name, site: "site1", mce: "ocp4-prod-mce-site1-a", kind: "tenant", spec_name: "gpu-small", ...extra }) as ClusterStatus;
const LARK = cluster("ocp4-prod-lark-site1");
const KV = cluster("ocp4-prod-kv-site1-az1-a", { mce: "ocp4-prod-seed-site1-az1-a", kind: "kv", spec_name: null });
const MCE = { name: "ocp4-prod-mce-site1-a", site: "site1", kind: "mce", zone: null } as Mce;
const SEED = { name: "ocp4-prod-seed-site1-az1-a", site: "site1", kind: "seed", zone: "az1" } as Mce;
const SPEC = { metadata: { name: "gpu-small", version: "1.2.0", description: "A100 nodes" } } as SpecEntry;
const ADDON = { team: "falcon", name: "cert-manager" } as CatalogEntry;
const MR = {
  iid: 12, title: "[Wingman/Day1] Update cluster ocp4-prod-lark-site1", repo: "day1",
  author: { username: "alice", name: "Alice", avatar_url: null }, source_branch: "wingman/update-lark",
} as MRDetail;
const DAY2_MR = { ...MR, iid: 4, repo: "day2", team: "falcon", title: "Install cert-manager" } as MRDetail;

const sources = (admin: boolean, extra: Partial<SearchSources> = {}): SearchSources => ({
  admin,
  clusters: [LARK, KV],
  specs: [SPEC],
  addons: [ADDON],
  approvals: [MR, DAY2_MR],
  mces: [MCE, SEED],
  pages: {
    customers: [{ label: "Clusters", href: "/clusters", section: "Platform" }, { label: "Settings", href: "/settings", section: "Help" }],
    infrastructure: [{ label: "Policies", href: "/policies", section: "Infrastructure" }, { label: "Settings", href: "/settings", section: "Help" }],
  },
  frozen: null,
  ...extra,
});

const labels = (items: ReturnType<typeof searchItems>, group: string) => items.filter((i) => i.group === group).map((i) => i.label);

describe("searchItems for an admin", () => {
  const items = searchItems(sources(true));

  it("has the actions, both workspaces' pages once each, every cluster, the MCEs and the seeds", () => {
    expect(labels(items, "actions")).toEqual(["New cluster", "New flavor", "Freeze changes"]);
    expect(labels(items, "pages")).toEqual(["Clusters", "Settings", "Policies"]);
    expect(labels(items, "clusters")).toEqual([LARK.name, KV.name]);
    expect(labels(items, "mces")).toEqual([MCE.name, SEED.name]);
  });

  it("opens a cluster at its site and MCE, a KV one tagged; an MCE and a seed on their pages", () => {
    const lark = items.find((i) => i.label === LARK.name);
    expect(lark).toMatchObject({ hint: "site1 / ocp4-prod-mce-site1-a", href: "/clusters/ocp4-prod-lark-site1?site=site1&mce=ocp4-prod-mce-site1-a" });
    expect(items.find((i) => i.label === KV.name)?.tag).toBe("KV");
    expect(items.find((i) => i.label === MCE.name)?.href).toBe("/mces/ocp4-prod-mce-site1-a");
    expect(items.find((i) => i.label === SEED.name)).toMatchObject({ href: "/seeds/ocp4-prod-seed-site1-az1-a", tag: "Seed" });
  });

  it("opens another network's MCE on its hosted clusters and its seed on the seeds: they have no page there", () => {
    const remote = searchItems(sources(true, { readOnly: "network2 is read-only here" }));
    expect(remote.find((i) => i.label === MCE.name)?.href).toBe("/clusters?site=site1&mce=ocp4-prod-mce-site1-a");
    expect(remote.find((i) => i.label === SEED.name)?.href).toBe("/seeds");
  });

  it("opens a flavor, an add-on and a pending MR on their pages", () => {
    expect(items.find((i) => i.group === "flavors")).toMatchObject({ label: "gpu-small", hint: "v1.2.0", href: "/specs/gpu-small" });
    expect(items.find((i) => i.group === "addons")).toMatchObject({ label: "cert-manager", hint: "falcon", href: "/addons/falcon/cert-manager" });
    expect(items.filter((i) => i.group === "approvals").map((i) => [i.hint, i.href])).toEqual([
      ["!12 · day1", "/approvals/day1-12"],
      ["!4 · falcon", "/approvals/day2-falcon-4"],
    ]);
  });

  it("holds the create forms during a whole-platform freeze, with its hint, and never Freeze changes", () => {
    const frozen = "Changes frozen until Thu, Dec 31, 18:00 · Incident";
    const held = searchItems(sources(true, { frozen })).filter((i) => i.group === "actions");
    expect(held.map((i) => [i.label, i.disabled ?? null])).toEqual([
      ["New cluster", frozen],
      ["New flavor", frozen],
      ["Freeze changes", null],
    ]);
    expect(held[2].action).toBe("freeze-changes");
  });

  it("holds every action, Freeze changes too, while another network is shown read-only (ADR-0081)", () => {
    const readOnly = "network2 is read-only here";
    const held = searchItems(sources(true, { frozen: readOnly, readOnly })).filter((i) => i.group === "actions");
    expect(held.map((i) => [i.label, i.disabled ?? null])).toEqual([
      ["New cluster", readOnly],
      ["New flavor", readOnly],
      ["Freeze changes", readOnly],
    ]);
  });
});

describe("searchItems for a viewer", () => {
  // As if a read held an admin's rows (a stale cache): the viewer still gets none of them
  const items = searchItems(sources(false, { frozen: "Changes frozen" }));

  it("has no action, no Infrastructure page, no KV cluster, no MCE and no seed", () => {
    expect(labels(items, "actions")).toEqual([]);
    expect(labels(items, "pages")).toEqual(["Clusters", "Settings"]);
    expect(labels(items, "clusters")).toEqual([LARK.name]);
    expect(labels(items, "mces")).toEqual([]);
    expect(JSON.stringify(items)).not.toContain("seed");
  });

  it("shows a cluster at its site alone and opens it by its name (ADR-0068)", () => {
    const lark = items.find((i) => i.label === LARK.name);
    expect(lark).toMatchObject({ hint: "site1", href: "/clusters/ocp4-prod-lark-site1" });
    expect(lark?.keywords).not.toContain("ocp4-prod-mce-site1-a");
  });

  it("still finds the flavors, the add-ons and the pending MRs", () => {
    expect(labels(items, "flavors")).toEqual(["gpu-small"]);
    expect(labels(items, "addons")).toEqual(["cert-manager"]);
    expect(labels(items, "approvals")).toHaveLength(2);
  });
});

describe("searchItems before the reads answer", () => {
  it("has the pages and actions alone", () => {
    const items = searchItems({ ...sources(true), clusters: undefined, specs: undefined, addons: undefined, approvals: undefined, mces: undefined });
    expect(new Set(items.map((i) => i.group))).toEqual(new Set(["actions", "pages"]));
  });
});

/** A Storage stand-in: a map, or one that throws as a blocked localStorage does. */
function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), items };
}
const blocked = {
  getItem: (): string | null => {
    throw new DOMException("denied", "SecurityError");
  },
  setItem: (): void => {
    throw new DOMException("full", "QuotaExceededError");
  },
};

describe("the recent list", () => {
  it("keeps the ids opened, newest first, each once, at most eight", () => {
    const storage = memoryStorage();
    for (const id of ["a", "b", "a", "c"]) rememberRecent(storage, id);
    expect(readRecent(storage)).toEqual(["c", "a", "b"]);
    for (const id of ["d", "e", "f", "g", "h", "i", "j"]) rememberRecent(storage, id);
    expect(readRecent(storage)).toEqual(["j", "i", "h", "g", "f", "e", "d", "c"]);
  });

  it("is empty when nothing is stored, what is stored is not a list of ids, or storage refuses", () => {
    expect(readRecent(memoryStorage())).toEqual([]);
    expect(readRecent(memoryStorage({ [RECENT_STORAGE_KEY]: "{oops" }))).toEqual([]);
    expect(readRecent(memoryStorage({ [RECENT_STORAGE_KEY]: '{"a":1}' }))).toEqual([]);
    expect(readRecent(memoryStorage({ [RECENT_STORAGE_KEY]: '["a",2,"b"]' }))).toEqual(["a", "b"]);
    expect(readRecent(blocked)).toEqual([]);
    expect(readRecent(undefined)).toEqual([]);
  });

  it("never throws when storage refuses a write", () => {
    expect(rememberRecent(blocked, "a")).toEqual(["a"]);
  });
});
