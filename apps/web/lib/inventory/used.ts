/**
 * herzi's used Agents (ADR-0057's 3.55.0 and 2026-12-17 amendments): free
 * Agents that carry a used-Agent label (herzi's `redbull.io/claimed`, or the
 * deployment's excluded labels). herzi never counts one as supply, no
 * NodePool that excludes the label takes it, and herzi takes it out of the
 * MCE where removal is on for its pool, so day1 never counts it as
 * available. This is the page's words for them, and for the NodePools that
 * do not exclude the label yet. The numbers are day1's.
 */

import type { MceInventory, UnguardedNodepool, UsedLabels } from "@/types";

/** `redbull.io/claimed`, or the deployment's keys joined. */
const keysText = (labels: UsedLabels): string => labels.keys.join(", ");

/** The tooltip of a used count: which servers, and why they are not available. */
export function usedHint(labels: UsedLabels, servers: string[], paused = false): string {
  const named = servers.length > 0 ? `: ${servers.join(", ")}` : "";
  const held = paused ? " herzi is paused on this pool, so it removes none of them until it is resumed." : "";
  return `Used, waiting for herzi to remove${named}. Each was installed in a cluster and is free again, labelled ${keysText(labels)}: herzi never counts it as supply, no NodePool that excludes the label takes it, and herzi takes it out of the MCE (remove-server-from-mce) once removal is turned on for its pool in herzi's config, which Wingman does not read. Not counted as available or in the total.${held}`;
}

/**
 * Whether the MCE's NodePools that lack the exclusion are worth a notice:
 * the deployment excludes the label (its rollout is under way), or herzi has
 * used Agents here that it removes only once nothing that matches them lacks it.
 */
export function showUnguarded(mce: MceInventory, labels: UsedLabels): boolean {
  return mce.unguarded.length > 0 && (labels.source === "setting" || (mce.used ?? 0) > 0);
}

export interface UnguardedCluster {
  cluster: string;
  nodepools: UnguardedNodepool[];
}

/** The NodePools by cluster, in day1's order. */
export function byCluster(pools: UnguardedNodepool[]): UnguardedCluster[] {
  const groups = new Map<string, UnguardedCluster>();
  for (const pool of pools) {
    const group = groups.get(pool.cluster) ?? { cluster: pool.cluster, nodepools: [] };
    group.nodepools.push(pool);
    groups.set(pool.cluster, group);
  }
  return [...groups.values()];
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** `3 NodePools in 2 clusters do not exclude redbull.io/claimed`. */
export function unguardedSummary(mce: MceInventory, labels: UsedLabels): string {
  const clusters = byCluster(mce.unguarded).length;
  const pools = mce.unguarded.length;
  const verb = pools === 1 ? "does" : "do";
  return `${plural(pools, "NodePool", "NodePools")} in ${plural(clusters, "cluster", "clusters")} ${verb} not exclude ${keysText(labels)}`;
}

/** Why it matters, what Wingman cannot see, and how a cluster takes the exclusion. */
export function unguardedHint(labels: UsedLabels): string {
  return `herzi removes a used Agent only once every NodePool that could take it excludes ${keysText(labels)}; until then such a NodePool may bind it again. These are the NodePools of this MCE's cluster files, what Wingman can see: herzi may also wait on NodePools no cluster file holds, on AgentMachineTemplates and on AgentMachines still waiting for an Agent, and it removes nothing where removal is not turned on for the pool. Each cluster takes the exclusion through its own merge request (ADR-0065), never all at once. A Replace NodePool is left out of it, since every node would be replaced: change it to InPlace first.`;
}
