/**
 * The create form's node types (ADR-0072): the MCE's, read from day1 (its
 * hub's, or with live status off the day1 repo's, ADR-0072's 2026-12-02
 * amendment), its zones, and the rules that size each nodepool's zones. The
 * MCE is the one placement picked on the last render, since placement asks
 * for the servers the nodepools' zones need: the picked MCE has every zone the
 * last needs named, so the needs only grow with a new pick and settle.
 */

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { nodepoolTypes, withTyped } from "@/lib/node-type-choices";
import type { MceZones, NodeType } from "@/types";
import type { FlavorLocks } from "./flavor-form";

/** A day1 read of the MCE; `null` from a day1 that does not answer it (before 3.73, live status off). */
function useMceRead<T>(key: readonly unknown[], read: () => Promise<T>, enabled: boolean) {
  return useQuery<T | null>({
    queryKey: key,
    queryFn: async () => {
      try {
        return await read();
      } catch (error) {
        if (isApiError(error, "FEATURE_DISABLED")) return null;
        throw error;
      }
    },
    enabled,
    // Another pick keeps the last MCE's while it loads: the needs do not drop out and come back
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * The MCE's node types with each nodepool's own the list lacks (typed, or a
 * flavor's preset; never beside the hub's list), and its zones. `data` is
 * `undefined` until an MCE is read; a failed read is an empty list.
 */
export function useNodeTypes(mce: string, enabled: boolean, form: Record<string, unknown>) {
  const on = Boolean(mce) && enabled;
  const types = useMceRead<NodeType[]>(day1Keys.fleet.nodeTypes(mce), () => day1Api.fleet.nodeTypes(mce), on);
  const zones = useMceRead<MceZones>(day1Keys.fleet.zones(mce), () => day1Api.fleet.zones(mce), on);
  const named = nodepoolTypes(form).join(" ");
  const read = types.data !== undefined || types.isError;
  const data = useMemo(
    () => (read ? withTyped(types.data ?? null, zones.data, named ? named.split(" ") : []) : undefined),
    [read, types.data, zones.data, named]
  );
  return { data, zones: zones.data, isLoading: types.isLoading || zones.isLoading, error: types.error ?? zones.error };
}

export interface ZoneRules {
  /** The flavor locks the nodepool's replicas: every zone has them, and they are sent. */
  locked: (index: number) => boolean;
  /** Every zone has the nodepool's replicas (a ratio or a lock). */
  fixed: (index: number) => boolean;
  /** Why every zone has the nodepool's replicas; `null` when each zone is set apart. */
  why: (index: number) => string | null;
}

/** How each nodepool's zones are sized: a ratio sizes every zone of a sized nodepool, a lock fixes them. */
export function zoneRules(ratio: readonly number[], size: number | null, locks: FlavorLocks): ZoneRules {
  const locked = (i: number) => locks.values.has(`nodepools[${i}].replicas`);
  const why = (i: number) =>
    i < ratio.length ? `ratio ${ratio[i]} × size ${size ?? "?"}` : locked(i) ? "locked by the flavor" : null;
  return { locked, why, fixed: (i: number) => why(i) !== null };
}
