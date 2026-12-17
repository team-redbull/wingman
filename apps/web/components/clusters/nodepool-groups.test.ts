import { describe, expect, it } from "vitest";
import type { NodePoolNodes, NodePoolValues } from "@/types";
import { cardItems, isEmptyRow } from "./nodepool-groups";
import { nodepoolRows } from "./nodepool-rows";

const np = (infraEnv: string, name: string | null, replicas: number | null): NodePoolValues => ({
  name,
  infra_env_name: infraEnv,
  replicas,
  allow_deletion: null,
  configs: [],
  node_labels: {},
  tuning_config: null,
});
const hub = (name: string, nodes: number, ready = nodes): NodePoolNodes =>
  ({ name, wanted: nodes, autoscaling: null, ready, version: null, upgrade_type: null, agent_selector: null, update: null, problems: [], free_agents: null, nodes: Array.from({ length: nodes }, () => ({})) }) as unknown as NodePoolNodes;

const shown = (items: ReturnType<typeof cardItems>) =>
  items.map((i) => (i.kind === "head" ? `# ${i.label}: ${i.detail}` : `${i.grouped ? "  " : ""}${i.row.kind === "file" ? i.row.np.name : i.row.pool.name}`));

describe("the Node pools card's groups (ADR-0075)", () => {
  const pools = [
    np("c200-mtl-az1", "c200-mtl-az1-primary", 2),
    np("c203-mtl-az1", "c203-mtl-az1-primary", 1),
    np("c200-mtl-az2", "c200-mtl-az2-primary", 0),
  ];

  it("groups by the flavor's names and node types, a nodepool with no NodePool a heading alone, the MCE's own last", () => {
    const rows = nodepoolRows(pools, [hub("from-mce-values", 1)], "prod-solr-site1-a");
    expect(shown(cardItems(rows, pools, ["primary", "replicas"]))).toEqual([
      "# Nodepool primary · c200-mtl: 2 zones, 2 nodes: az1 2 · az2 0, one configuration",
      "  c200-mtl-az1-primary",
      "  c200-mtl-az2-primary",
      "# Nodepool primary · c203-mtl: 1 zone, 1 node: az1 1, one configuration",
      "  c203-mtl-az1-primary",
      "# Nodepool replicas: no NodePool: every zone at 0",
      "from-mce-values",
    ]);
  });

  it("keeps the file's order and groups of several by node type and suffix without a flavor", () => {
    const rows = nodepoolRows(pools, [], null);
    expect(shown(cardItems(rows, pools, null))).toEqual([
      "# c200-mtl · primary: 2 zones, 2 nodes: az1 2 · az2 0, one configuration",
      "  c200-mtl-az1-primary",
      "c203-mtl-az1-primary",
      "  c200-mtl-az2-primary",
    ]);
  });

  it("marks a NodePool empty only at 0 replicas with no node on the hub, and only when the hub is read", () => {
    expect(isEmptyRow(np("a", "a", 0), hub("a", 0), true)).toBe(true);
    expect(isEmptyRow(np("a", "a", 0), null, true)).toBe(true); // not on the MCE yet
    expect(isEmptyRow(np("a", "a", 0), hub("a", 1), true)).toBe(false);
    expect(isEmptyRow(np("a", "a", 0), hub("a", 0, 1), true)).toBe(false);
    expect(isEmptyRow(np("a", "a", 1), hub("a", 0), true)).toBe(false);
    expect(isEmptyRow(np("a", "a", 0), hub("a", 0), false)).toBe(false);
  });
});

describe("the Node pools card and an unzoned InfraEnv", () => {
  it("says no zone for the NodePool on the node type's InfraEnv with no zone", () => {
    const pools = [np("c200-mtl", "c200-mtl-primary", 1), np("c200-mtl-az1", "c200-mtl-az1-primary", 2)];
    const items = cardItems(nodepoolRows(pools, [], null), pools, ["primary"]);
    expect(items[0]).toMatchObject({ kind: "head", label: "Nodepool primary · c200-mtl", detail: "2 zones, 3 nodes: no zone 1 · az1 2, one configuration" });
  });
});
