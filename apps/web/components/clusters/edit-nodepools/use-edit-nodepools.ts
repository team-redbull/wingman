"use client";

/**
 * What Edit cluster's Nodepools view reads beside the text (ADR-0075): the
 * cluster's flavor (its nodepool names and the locks day1 enforces), the
 * MCE's node types and zones (for Add node type and each node type's zones; a
 * node type is typed only where the hub did not list them), and the cluster's
 * NodePools on the hub (an empty one, 0 replicas and no node, may be deleted;
 * without live status none is offered).
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { flavorLocks, type FlavorLocks } from "@/components/clusters/create/flavor-locks";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { flavorNames } from "@/lib/logical-names";
import { useClusterNodes } from "@/lib/nodes";
import type { MceZones, NodePoolNodes, NodeType, SpecDetail } from "@/types";

function useSpec(specName: string | null): SpecDetail | undefined {
  return useQuery<SpecDetail>({
    queryKey: day1Keys.specs.one(specName ?? ""),
    queryFn: () => day1Api.specs.get(specName ?? ""),
    enabled: Boolean(specName),
    staleTime: 60_000,
    retry: false,
  }).data;
}

/** The flavor's logical nodepool names; `null` without a flavor, or until it is read (or when it cannot be). */
export function useFlavorNames(specName: string | null): string[] | null {
  const spec = useSpec(specName);
  return spec ? flavorNames(spec.spec.day1) : null;
}

/** The cluster's flavor as the editor reads it: its name, its nodepools' names and its locks; `null` until read. */
export interface EditFlavor {
  name: string | null;
  names: string[] | null;
  locks: FlavorLocks | null;
}

export function useFlavor(specName: string | null): EditFlavor {
  const spec = useSpec(specName);
  return useMemo(
    () => ({ name: specName, names: spec ? flavorNames(spec.spec.day1) : null, locks: spec ? flavorLocks(spec) : null }),
    [specName, spec]
  );
}

/** A day1 read of the MCE; `null` when day1 does not answer it (live status off before 3.73), `undefined` while read. */
function useMceRead<T>(key: readonly unknown[], read: () => Promise<T>, mce: string): T | null | undefined {
  const query = useQuery<T | null>({
    queryKey: key,
    queryFn: async () => {
      try {
        return await read();
      } catch (error) {
        if (isApiError(error, "FEATURE_DISABLED")) return null;
        throw error;
      }
    },
    enabled: Boolean(mce),
    staleTime: 60_000,
    retry: false,
  });
  return query.isError ? null : query.data;
}

/** The MCE's node types; `null` when day1 does not list them, `undefined` while read. */
export const useMceNodeTypes = (mce: string): NodeType[] | null | undefined =>
  useMceRead(day1Keys.fleet.nodeTypes(mce), () => day1Api.fleet.nodeTypes(mce), mce);

/** The MCE's zones, and where day1 read its node types (its hub, or the day1 repo). */
export const useMceZones = (mce: string): MceZones | null | undefined =>
  useMceRead(day1Keys.fleet.zones(mce), () => day1Api.fleet.zones(mce), mce);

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
