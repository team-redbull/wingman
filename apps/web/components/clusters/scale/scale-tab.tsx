"use client";

import { createContext, useContext } from "react";
import { useFrozen } from "@/components/freezes/use-freezes";
import { frozenHint } from "@/lib/freezes";
import { useScaleBusy, useScaleOptions } from "@/lib/scale/queries";
import { useScaleChange, type ScaleChangeState } from "@/lib/scale/change";
import { changeWords, MAX_REPLICAS } from "@/lib/scale/model";
import type { ScaleOptions } from "@/types";

/** Where the Nodepools tab says, once, why nothing can be scaled now; every stepper points there. */
export const BUSY_ID = "scale-busy-reason";

/** What every Scale control on the Nodepools tab shares: the day1 file's NodePools, the one change, and why it waits. */
export interface ScaleTabValue {
  cluster: { name: string; where: string };
  options: ScaleOptions;
  isAdmin: boolean;
  /** Why nothing can start now (a run of the cluster is going, or a change freeze holds it); `null` when something can. */
  busy: string | null;
  state: ScaleChangeState;
}

const ScaleTabContext = createContext<ScaleTabValue | null>(null);

/** The Nodepools tab's Scale, or `null` while scaling is off or not read yet. */
export function useScaleTab(): ScaleTabValue | null {
  return useContext(ScaleTabContext);
}

/** The change in words, for the one live region: `zone-a: 2 → 3 (+1)`. */
function announcement({ state }: ScaleTabValue): string {
  const { change, current, asked } = state;
  if (!change) return "";
  if (asked === null) return `${change.nodepool}: replicas are a whole number from 0 to ${MAX_REPLICAS}.`;
  return `${change.nodepool}: ${changeWords(current, asked)}`;
}

/**
 * Scale's state for the whole Nodepools tab (ADR-0062, its amendments): the
 * NodePool cards and the NodePool sizes share one change, so changing any
 * stepper puts every other back. The change is announced from one place.
 * Nothing while scaling is off.
 */
export function ScaleTab({
  name,
  where,
  isAdmin,
  enabled = true,
  children,
}: {
  name: string;
  where: string;
  isAdmin: boolean;
  enabled?: boolean;
  children: React.ReactNode;
}) {
  const read = useScaleOptions(name, where, { enabled });
  const options = read.data?.state === "on" ? read.data.options : null;
  const running = useScaleBusy(name, where);
  // A change freeze over the cluster's MCE or site holds every zone, with the freeze as the reason (ADR-0079)
  const at = new URLSearchParams(where);
  const frozen = useFrozen({ site: at.get("site"), mce: at.get("mce") });
  const busy = frozen ? frozenHint(frozen) : running;
  const state = useScaleChange(name, where, options);
  const value: ScaleTabValue | null = options ? { cluster: { name, where }, options, isAdmin, busy, state } : null;
  return (
    <ScaleTabContext.Provider value={value}>
      {children}
      {value && isAdmin && (
        <p role="status" className="sr-only" data-testid="scale-announce">
          {announcement(value)}
        </p>
      )}
    </ScaleTabContext.Provider>
  );
}
