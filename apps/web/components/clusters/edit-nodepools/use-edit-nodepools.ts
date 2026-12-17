"use client";

/**
 * What Edit cluster's Nodepools panel reads beside the text (ADR-0075): the
 * cluster's flavor's nodepool names (the spec read), the MCE's node types
 * (for Add node type and each node type's zones), and the cluster's
 * NodePools on the hub (an empty one, 0 replicas and no node, may be
 * deleted; without live status none is offered).
 */

import { useQuery } from "@tanstack/react-query";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { flavorNames } from "@/lib/logical-names";
import { useClusterNodes } from "@/lib/nodes";
import type { NodePoolNodes, NodeType, SpecDetail } from "@/types";

/** The flavor's logical nodepool names; `null` without a flavor, or until it is read (or when it cannot be). */
export function useFlavorNames(specName: string | null): string[] | null {
  const spec = useQuery<SpecDetail>({
    queryKey: day1Keys.specs.one(specName ?? ""),
    queryFn: () => day1Api.specs.get(specName ?? ""),
    enabled: Boolean(specName),
    staleTime: 60_000,
    retry: false,
  });
  return spec.data ? flavorNames(spec.data.spec.day1) : null;
}

/** The MCE's node types; `null` when day1 does not list them (live status off before 3.73), `undefined` while read. */
export function useMceNodeTypes(mce: string): NodeType[] | null | undefined {
  const types = useQuery<NodeType[] | null>({
    queryKey: day1Keys.fleet.nodeTypes(mce),
    queryFn: async () => {
      try {
        return await day1Api.fleet.nodeTypes(mce);
      } catch (error) {
        if (isApiError(error, "FEATURE_DISABLED")) return null;
        throw error;
      }
    },
    enabled: Boolean(mce),
    staleTime: 60_000,
    retry: false,
  });
  return types.isError ? null : types.data;
}

/**
 * The cluster's NodePools on the hub, by name; `null` when they cannot be
 * known (live status off, the read failed or is still running): then no
 * NodePool is offered for deletion.
 */
export function useHubPools(name: string, where: string): { pools: ReadonlyMap<string, NodePoolNodes> | null; off: boolean } {
  const read = useClusterNodes(name, where, { enabled: Boolean(name) }).data;
  if (!read || read.off) return { pools: null, off: Boolean(read?.off) };
  return { pools: new Map(read.data.node_pools.map((pool) => [pool.name, pool])), off: false };
}

/** Whether a NodePool may be deleted: 0 replicas in the file and, on the hub, no node at all (ADR-0075). */
export function isEmptyPool(replicas: unknown, hub: ReadonlyMap<string, NodePoolNodes> | null, name: string): boolean {
  if (replicas !== 0 || hub === null) return false;
  const pool = hub.get(name);
  return !pool || (pool.nodes.length === 0 && pool.ready === 0);
}
