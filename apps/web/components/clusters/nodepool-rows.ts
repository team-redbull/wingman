/**
 * The pure part of the cluster page's nodepools card (nodepools-card.tsx):
 * its rows, which of the MCE's NodePools a file's nodepool is, and what a
 * row says of its NodePool.
 */

import { renderedName } from "@/lib/nodepool-names";
import type { NodePoolNodes, NodePoolValues } from "@/types";

/** A nodepool of the file with the MCE's NodePool it is, if read; or a NodePool of the MCE's the file does not list. */
export type PoolRow =
  | { key: string; kind: "file"; index: number; np: NodePoolValues; poolName: string | null; pool: NodePoolNodes | null }
  | { key: string; kind: "mce"; pool: NodePoolNodes };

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

/**
 * The card's rows: the file's nodepools, each with the MCE's NodePool it is,
 * then the MCE's NodePools no nodepool of the file is (they come from the
 * site or MCE values). `clusterName` is `null` when the card does not read
 * the MCE (`pools` is then empty): a nodepool's name is then its own only.
 */
export function nodepoolRows(nodepools: NodePoolValues[], pools: NodePoolNodes[], clusterName: string | null): PoolRow[] {
  // Either shape of name (ADR-0071); a pool a nodepool takes by name is never another's by selector
  const poolNames = nodepools.map((np) => (clusterName !== null ? renderedName({ name: np.name, infraEnvName: np.infra_env_name }, clusterName) : np.name));
  const taken = new Set(pools.filter((p) => poolNames.includes(p.name)).map((p) => p.name));
  const rows: PoolRow[] = nodepools.map((np, index) => {
    const pool = clusterName !== null ? matchPool(pools, { name: np.name, infraEnv: np.infra_env_name, clusterName }, taken) : null;
    return { key: `file-${index}`, kind: "file", index, np, poolName: poolNames[index], pool };
  });
  const matched = new Set(rows.flatMap((r) => (r.kind === "file" && r.pool ? [r.pool.name] : [])));
  for (const pool of pools) {
    if (!matched.has(pool.name)) rows.push({ key: `mce-${pool.name}`, kind: "mce", pool });
  }
  return rows;
}

/** What a row says of its NodePool. */
export interface RowText {
  /** What the row's chevron calls it. */
  label: string;
  /** The InfraEnv it draws on: the file's, else read from the MCE's selector. */
  infraEnv: string | null;
  /** Its name on the MCE: the file's own, or the one the chart derives. */
  poolName: string | null;
  /** The file's replicas, else the MCE's (a range when it autoscales). */
  replicas: number | string;
  testId: string;
}

export function rowText(row: PoolRow): RowText {
  if (row.kind === "file") {
    return {
      label: row.poolName ?? row.np.infra_env_name ?? "this nodepool",
      infraEnv: row.np.infra_env_name,
      poolName: row.np.name ?? row.poolName,
      replicas: row.np.replicas ?? "—",
      testId: `nodepool-row-${row.index}`,
    };
  }
  const { pool } = row;
  return {
    label: pool.name,
    infraEnv: infraEnvOf(pool),
    poolName: pool.name,
    replicas: pool.wanted ?? (pool.autoscaling ? `${pool.autoscaling.min}–${pool.autoscaling.max}` : "—"),
    testId: `nodepool-row-mce-${pool.name}`,
  };
}
