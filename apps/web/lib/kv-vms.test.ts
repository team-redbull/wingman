import { describe, expect, it } from "vitest";
import { filterKvVms, groupKvVms, kvVmSizeWords, kvVmSummary, mceCountWords } from "./kv-vms";
import type { KvVm, KvVmCounts } from "@/types";

const PROD = "ocp4-prod-mce-site1-a";
const PREP = "ocp4-prep-mce-site1-a";

function vm(name: string, extra: Partial<KvVm> = {}): KvVm {
  return {
    id: `srv_${name}`, name, url: `http://server-scan.example/servers/srv_${name}`, place: "in_cluster", state: "INSTALLED",
    cluster: null, cluster_ref: null, mce: PROD, size: null, health: "HEALTHY", maintenance: false, stale: false,
    reachable: true, contested: false, contested_with: null, node: null, last_seen_at: null,
    ...extra,
  };
}

const inCluster = (name: string, cluster: string, mce: string | null = PROD, known = true) =>
  vm(name, { cluster, mce, cluster_ref: known && mce ? { name: cluster, site: "site1", mce } : null });
const spare = (name: string, mce: string | null = PROD) => vm(name, { place: "spare", state: "INSTALLED_TO_INVENTORY", mce });
const notInstalled = (name: string) => vm(name, { place: "not_installed", state: "AVAILABLE", mce: null });

function counts(extra: Partial<KvVmCounts>): KvVmCounts {
  return { total: 0, in_clusters: 0, spares: 0, not_installed: 0, clusters: 0, mces: 0, by_mce: [], by_cluster: [], ...extra };
}

describe("groupKvVms", () => {
  const vms = [
    notInstalled("ocp-c200-kv8-site1-zz000001"),
    spare("ocp-c200-kv16-site1-sp000002"),
    inCluster("ocp-c200-kv32-site1-he000002", "ocp4-prod-heron-site1"),
    inCluster("ocp-c200-kv8-site1-ey000001", "ocp4-prep-eyal-site1", PREP),
    inCluster("ocp-c200-kv32-site1-he000001", "ocp4-prod-heron-site1"),
    inCluster("ocp-c200-kv16-site1-ow000001", "ocp4-prod-owl-site1"),
    spare("ocp-c200-kv16-site1-sp000001"),
    inCluster("ocp-c200-kv8-site1-xx000001", "ocp4-prod-gone-site1", PROD, false),
    vm("ocp-c200-kv8-site1-nm000001", { mce: null }),
  ];

  it("puts each MCE's tenant clusters, then its spares, by name; the MCE server-scan does not name last", () => {
    const groups = groupKvVms(vms);
    expect(groups.mces.map((m) => m.mce)).toEqual([PREP, PROD, null]);
    const prod = groups.mces[1];
    expect(prod.clusters.map((c) => c.name)).toEqual(["ocp4-prod-gone-site1", "ocp4-prod-heron-site1", "ocp4-prod-owl-site1"]);
    expect(prod.clusters[1].vms.map((v) => v.name)).toEqual(["ocp-c200-kv32-site1-he000001", "ocp-c200-kv32-site1-he000002"]);
    expect(prod.spares.map((v) => v.name)).toEqual(["ocp-c200-kv16-site1-sp000001", "ocp-c200-kv16-site1-sp000002"]);
    expect(groups.mces[2].clusters).toEqual([{ name: null, ref: null, vms: [vms[8]] }]);
  });

  it("keeps a cluster's Wingman page when day1 knows it, and none when it does not", () => {
    const prod = groupKvVms(vms).mces[1];
    expect(prod.clusters[0].ref).toBeNull();
    expect(prod.clusters[1].ref).toEqual({ name: "ocp4-prod-heron-site1", site: "site1", mce: PROD });
  });

  it("sets the VMs not installed yet apart", () => {
    expect(groupKvVms(vms).notInstalled.map((v) => v.name)).toEqual(["ocp-c200-kv8-site1-zz000001"]);
  });

  it("groups nothing into nothing", () => {
    expect(groupKvVms([])).toEqual({ mces: [], notInstalled: [] });
  });

  it("counts an MCE's own line", () => {
    const [prep, prod] = groupKvVms(vms).mces;
    expect(mceCountWords(prod)).toBe("4 in 3 tenant clusters · 2 available");
    expect(mceCountWords(prep)).toBe("1 in 1 tenant cluster");
    expect(mceCountWords({ mce: PROD, clusters: [], spares: [spare("s")] })).toBe("1 available");
  });
});

describe("kvVmSummary", () => {
  it("says every part, in plain words", () => {
    const summary = kvVmSummary(
      counts({
        total: 13, in_clusters: 9, spares: 3, not_installed: 1, clusters: 4, mces: 2,
        by_mce: [
          { mce: PROD, in_clusters: 7, spares: 2, clusters: 3 },
          { mce: PREP, in_clusters: 2, spares: 1, clusters: 1 },
        ],
      })
    );
    expect(summary).toBe("13 VMs: 9 in 4 tenant clusters, 3 available in 2 MCEs' inventories, 1 not installed yet");
  });

  it("is singular for one, and leaves out a part with nothing in it", () => {
    expect(kvVmSummary(counts({ total: 1, in_clusters: 1, clusters: 1, mces: 1 }))).toBe("1 VM: 1 in 1 tenant cluster");
    expect(
      kvVmSummary(counts({ total: 2, spares: 2, mces: 1, by_mce: [{ mce: PROD, in_clusters: 0, spares: 2, clusters: 0 }] }))
    ).toBe("2 VMs: 2 available in 1 MCE's inventory");
    expect(kvVmSummary(counts({ total: 4, not_installed: 4 }))).toBe("4 VMs: 4 not installed yet");
  });

  it("does not count clusters or MCEs server-scan does not name", () => {
    expect(kvVmSummary(counts({ total: 3, in_clusters: 2, spares: 1 }))).toBe("3 VMs: 2 in tenant clusters, 1 available");
  });

  it("says no VMs for none", () => {
    expect(kvVmSummary(counts({}))).toBe("No VMs");
  });
});

describe("kvVmSizeWords", () => {
  it("names the size, the vCPUs and the memory", () => {
    expect(kvVmSizeWords({ flavor: "c200", size: "kv32", cpus: 32, memory_gib: 240 })).toBe("kv32 · 32 vCPU · 240 GiB");
  });

  it("keeps a half GiB and groups thousands", () => {
    expect(kvVmSizeWords({ flavor: "c200", size: "kv1", cpus: 1, memory_gib: 7.5 })).toBe("kv1 · 1 vCPU · 7.5 GiB");
    expect(kvVmSizeWords({ flavor: "c200", size: "kv160", cpus: 160, memory_gib: 1200 })).toBe("kv160 · 160 vCPU · 1,200 GiB");
  });
});

describe("filterKvVms", () => {
  const vms = [
    inCluster("ocp-c200-kv32-site1-he000001", "ocp4-prod-heron-site1"),
    vm("ocp-c200-kv32-site1-bb000001", { cluster: "prod-karniol-site1", node: "ocp-dell-r760-site1-64c-512gb-dlfake0901" }),
    spare("ocp-c200-kv16-site1-sp000001", PREP),
  ];

  it("keeps every VM for an empty search", () => {
    expect(filterKvVms(vms, "  ")).toHaveLength(3);
  });

  it("matches the name, the tenant cluster, the MCE or the KV node, in any case", () => {
    expect(filterKvVms(vms, "HE000001").map((v) => v.name)).toEqual(["ocp-c200-kv32-site1-he000001"]);
    expect(filterKvVms(vms, "karniol").map((v) => v.name)).toEqual(["ocp-c200-kv32-site1-bb000001"]);
    expect(filterKvVms(vms, "prep-mce").map((v) => v.name)).toEqual(["ocp-c200-kv16-site1-sp000001"]);
    expect(filterKvVms(vms, "dlfake0901").map((v) => v.name)).toEqual(["ocp-c200-kv32-site1-bb000001"]);
    expect(filterKvVms(vms, "nothing-here")).toEqual([]);
  });
});
