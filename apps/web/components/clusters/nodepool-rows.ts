/**
 * The pure part of the cluster page's nodepools card (nodepools-card.tsx):
 * which of the MCE's NodePools a file's nodepool is, and the InfraEnv a
 * NodePool draws on.
 */

import { renderedName } from "@/lib/nodepool-names";
import type { NodePoolNodes } from "@/types";

/**
 * The MCE's NodePool for a file's nodepool: by its name, either shape (its
 * `name`, else the chart's `<clusterName>-<infraEnv>`, ADR-0071). Failing that,
 * the one pool selecting its InfraEnv, among those no other nodepool of the
 * file takes by name (`taken`): several NodePools may draw from one InfraEnv.
 */
export function matchPool(
  pools: NodePoolNodes[],
  { name, infraEnv, clusterName }: { name: string | null; infraEnv: string | null; clusterName: string },
  taken: ReadonlySet<string> = new Set()
): NodePoolNodes | null {
  const expected = renderedName({ name, infraEnvName: infraEnv }, clusterName);
  const byName = expected ? pools.find((p) => p.name === expected) : undefined;
  if (byName) return byName;
  // An explicit name the MCE renamed is rare; the InfraEnv in the selector still finds the pool
  if (!infraEnv) return null;
  const bySelector = pools.filter((p) => !taken.has(p.name) && p.agent_selector?.endsWith(`=${infraEnv}`));
  return bySelector.length === 1 ? bySelector[0] : null;
}

/** The InfraEnv a NodePool draws on, from its selector in words (`…infraenvs.agent-install.openshift.io=<name>`). */
export function infraEnvOf(pool: NodePoolNodes): string | null {
  const selector = pool.agent_selector;
  if (!selector) return null;
  // One InfraEnv's label, or a NodePool that draws from several (ADR-0064): `... in (a, b)`
  const match = /infraenvs\.agent-install\.openshift\.io(?:=([^,\s]+)| in \(([^)]+)\))/.exec(selector);
  return match ? (match[1] ?? match[2]) : null;
}
