/**
 * The cluster page's tabs (ADR-0078): Overview, **Nodepools**, Drift and
 * History. Nodepools holds what the Nodes and YAML tabs held: the cluster's
 * logical nodepools with their sizes and Scale, the YAML of its file, and the
 * edit of both. Everyone gets it; a cluster's nodes, the servers it runs on,
 * stay an admin's (ADR-0038): day1 refuses a viewer's nodes read, so a
 * viewer's tab lists none.
 */

export const CLUSTER_TABS = ["overview", "nodepools", "drift", "history"] as const;
export type ClusterTab = (typeof CLUSTER_TABS)[number];

/** The Nodepools tab's two views of the file: its nodepools, or its YAML. */
export type NodepoolsView = "nodepools" | "yaml";

/** The tabs before ADR-0078, and the tab each one's links now open. */
const OLD_TABS: Readonly<Record<string, ClusterTab>> = { nodes: "nodepools", yaml: "nodepools" };

/**
 * The tab `?tab=` asks for (a flavor's rollout links a cluster to its
 * drift), else Overview. An old link's `nodes` or `yaml` opens Nodepools.
 */
export function requestedTab(param: string | null): ClusterTab {
  return CLUSTER_TABS.find((tab) => tab === param) ?? (param ? OLD_TABS[param] : undefined) ?? "overview";
}

/** The view `?tab=` asks for: YAML for an old `?tab=yaml` (or `?view=yaml`), else the nodepools. */
export function requestedView(tab: string | null, view: string | null = null): NodepoolsView {
  return tab === "yaml" || view === "yaml" ? "yaml" : "nodepools";
}

/** The cluster page opened on `tab` (`?tab=`), beside the `?site=&mce=` that place it (`where`, `clusterQuery`'s). */
export function clusterTabHref(name: string, where: string, tab: ClusterTab): string {
  const params = new URLSearchParams(where);
  params.set("tab", tab);
  return `/clusters/${encodeURIComponent(name)}?${params.toString()}`;
}
