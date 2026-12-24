import { describe, expect, it } from "vitest";
import type { MceInventory, PoolCount } from "@/types";
import { ELSEWHERE_SHOWN, foundElsewhere, infraEnvMatches, searchWords } from "./infra-env-search";

const pool = (infraEnv: string | null): PoolCount => ({
  infra_env: infraEnv, available: 1, usable: 1, hardware: [], ready: 1, needs_fix: 0, total: 1, server_prefix: null, zone: null, no_zone: 0,
  label_problems: [], used: [], herzi: { ignored: false, paused: false, blocked_until: null, no_hardware_since: null },
});

const mce = (name: string, infraEnvs: (string | null)[]): MceInventory => ({
  site: "site1", mce: name, known: true, servers: 1, in_clusters: 0, available: 1, usable: 1, pools: infraEnvs.map(pool), infra_envs: [],
  infra_envs_error: null, infra_envs_from: "mce", ready: 0, needs_fix: 0, total: 1, used: 0, used_error: null, unguarded: [],
});

describe("finding an InfraEnv by name", () => {
  it("find every word typed, in any order and case", () => {
    expect(infraEnvMatches("r650-mtl-az1", "r650 az1")).toBe(true);
    expect(infraEnvMatches("r650-mtl-az1", "AZ1   R650")).toBe(true);
    expect(infraEnvMatches("r650-mtl-az1", "R650-MTL")).toBe(true);
    expect(infraEnvMatches("r650-mtl-az1", "r650 az2")).toBe(false);
  });

  it("match everything on an empty search", () => {
    expect(infraEnvMatches("r650-mtl-az1", "")).toBe(true);
    expect(infraEnvMatches("r650-mtl-az1", "   ")).toBe(true);
    expect(searchWords("  r650   az1 ")).toEqual(["r650", "az1"]);
  });
});

describe("an InfraEnv the shown MCE lacks", () => {
  const mces = [
    mce("ocp4-prod-mce-site1-a", ["r650-mtl-az1", "r760-mtl-az1"]),
    mce("ocp4-prod-mce-site1-b", ["r650-mtl-az2", null, "r650-mtl-az1"]),
    mce("ocp4-prod-mce-site2-a", ["c200-mtl-az1"]),
  ];

  it("is found on the other MCEs, by name then MCE, never on the one shown", () => {
    expect(foundElsewhere(mces, "ocp4-prod-mce-site1-a", "r650")).toEqual([
      { mce: "ocp4-prod-mce-site1-b", infraEnv: "r650-mtl-az1" },
      { mce: "ocp4-prod-mce-site1-b", infraEnv: "r650-mtl-az2" },
    ]);
    expect(foundElsewhere(mces, "ocp4-prod-mce-site1-b", "c200 az1")).toEqual([{ mce: "ocp4-prod-mce-site2-a", infraEnv: "c200-mtl-az1" }]);
  });

  it("is not looked for on an empty search, nor past the limit", () => {
    expect(foundElsewhere(mces, "ocp4-prod-mce-site1-a", " ")).toEqual([]);
    expect(foundElsewhere(mces, "ocp4-prod-mce-site1-a", "mtl", 1)).toEqual([{ mce: "ocp4-prod-mce-site2-a", infraEnv: "c200-mtl-az1" }]);
    const many = [mce("a", []), mce("b", Array.from({ length: 20 }, (_, i) => `r650-mtl-az${i + 1}`))];
    expect(foundElsewhere(many, "a", "r650")).toHaveLength(ELSEWHERE_SHOWN);
  });
});
