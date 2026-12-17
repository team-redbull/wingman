import { describe, expect, it } from "vitest";
import { load } from "./infra-envs";
import { copiedEntry, withNodepoolFrom, withoutNodepool, withReplicas } from "./nodepool-text";

const FILE = `# specName: "solr"
owner:
  merkaz: "1234"
mastertag: 4.16.27-x86_64
nodepool:
  - infraEnvName: c200-mtl-az1
    name: c200-mtl-az1-primary
    replicas: 2   # two
    configs: [{"name": "workers-chrony-configuration"}, {"name": "nm-conf-prod-solr-site1-a-c200"}]
    nodeLabels: {"role": "solr", "topology.kubernetes.io/zone": "az1"}
    additionalInfraEnvNames: ["c200-mtl-az2"]
  - replicas: 0
    infraEnvName: c200-mtl-az2
    name: c200-mtl-az2-primary
vlanId: 1010
`;

const pools = (text: string | null) => (text ? (load(text)?.nodepool as Record<string, unknown>[]) : null);

describe("Edit cluster's NodePool edits (ADR-0075)", () => {
  it("set one NodePool's replicas, every other line kept", () => {
    const edited = withReplicas(FILE, 0, 3);
    expect(edited).toBe(FILE.replace("replicas: 2   # two", "replicas: 3   # two"));
    expect(pools(withReplicas(FILE, 1, 1))?.[1].replicas).toBe(1); // the item's first key
    const none = FILE.replace("    replicas: 2   # two\n", "");
    expect(withReplicas(none, 0, 4)).toBe(none.replace("  - infraEnvName: c200-mtl-az1\n", "  - infraEnvName: c200-mtl-az1\n    replicas: 4\n"));
    expect(withReplicas(FILE, 0, -1)).toBeNull();
    expect(withReplicas("nodepool: [{infraEnvName: a}]\n", 0, 1)).toBeNull(); // a layout it does not edit
  });

  it("delete a NodePool's lines, never the file's last", () => {
    const edited = withoutNodepool(FILE, 1);
    expect(pools(edited)?.map((p) => p.name)).toEqual(["c200-mtl-az1-primary"]);
    expect(edited).toContain("vlanId: 1010");
    expect(withoutNodepool(edited!, 0)).toBeNull();
  });

  it("copy a NodePool's configuration for a new zone or node type, with its own name, InfraEnv, replicas and zone label", () => {
    const source = pools(FILE)![0];
    expect(copiedEntry(source, { name: "c203-mtl-az3-primary", infraEnv: "c203-mtl-az3", replicas: 1, zone: "az3" })).toEqual({
      infraEnvName: "c203-mtl-az3",
      name: "c203-mtl-az3-primary",
      replicas: 1,
      configs: source.configs,
      nodeLabels: { role: "solr", "topology.kubernetes.io/zone": "az3" },
    });
    // Off the convention: no zone label; split by Agent label: the zone's selector and label
    expect(copiedEntry(source, { name: "hp-primary", infraEnv: "hp", replicas: 1, zone: null }).nodeLabels).toEqual({ role: "solr" });
    expect(copiedEntry(source, { name: "hp-az2-primary", infraEnv: "hp", replicas: 1, zone: "az2", byAgentLabel: true })).toMatchObject({
      matchAgentLabels: { "topology.kubernetes.io/zone": "az2" },
      nodeLabels: { role: "solr", "topology.kubernetes.io/zone": "az2" },
    });
  });

  it("add the copy after the last NodePool, at the list's indentation", () => {
    const edited = withNodepoolFrom(FILE, 0, { name: "c200-mtl-az3-primary", infraEnv: "c200-mtl-az3", replicas: 2, zone: "az3" });
    expect(edited).not.toBeNull();
    expect(edited!.startsWith(FILE.split("vlanId")[0])).toBe(true);
    expect(edited).toContain("  - infraEnvName: c200-mtl-az3\n    name: c200-mtl-az3-primary\n    replicas: 2\n");
    expect(pools(edited)?.length).toBe(3);
    expect(withNodepoolFrom(FILE, 5, { name: "x", infraEnv: "x", replicas: 1, zone: null })).toBeNull();
  });
});
