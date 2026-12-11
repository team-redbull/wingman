"use client";

/**
 * Wingman's pick of the MCE (ADR-0050), once the site, env and version are
 * chosen: ranked by the owner's mador (ADR-0028) and checked against the
 * servers the nodepools need, both debounced; and an admin's other choice
 * (decision 15).
 */

import { useMemo } from "react";
import { useDebounced } from "@/hooks/use-debounced";
import { placementNeeds, placementOwner, usePlacement } from "@/lib/placement";
import { zonedRequest } from "@/lib/zone-form";
import { requestVariables } from "./flavor-form";
import { NODEPOOLS } from "./form-paths";
import { OWNER_DEBOUNCE_MS, OWNER_MADOR, overriddenMce, placementFor } from "./model";
import type { ClusterForm } from "./use-cluster-form";
import type { ClusterWhere } from "./use-cluster-where";

export type McePlacement = ReturnType<typeof useMcePlacement>;

export function useMcePlacement(where: ClusterWhere, form: ClusterForm, flavorName: string | undefined) {
  const { site, env, version, versionsFresh, mces, mceOverride } = where;
  const { formValues, locks, nodeTypes } = form;

  // The owner placement ranks by: the mador, or the flavor's when it locks one (ADR-0028)
  const mador = placementOwner(locks.values.has(OWNER_MADOR) ? locks.values.get(OWNER_MADOR) : formValues[OWNER_MADOR]);
  const rankOwner = useDebounced(mador, OWNER_DEBOUNCE_MS);
  // The servers the cluster needs: each nodepool's InfraEnv and the replicas the form shows, as `need`s;
  // debounced as one string, so a new array is not a new read
  const needsKey = useMemo(
    () => placementNeeds(zonedRequest(requestVariables(formValues, locks), nodeTypes)[NODEPOOLS]).join(" "),
    [formValues, locks, nodeTypes]
  );
  const rankNeedsKey = useDebounced(needsKey, OWNER_DEBOUNCE_MS);
  const rankNeeds = useMemo(() => (rankNeedsKey ? rankNeedsKey.split(" ") : []), [rankNeedsKey]);
  const placementRead = usePlacement(
    versionsFresh && version
      ? { site, env, version, owner: rankOwner, flavor: flavorName, needs: rankNeeds }
      : null
  );
  // While the owner or the nodepools change, the last numbers stay (dimmed); another site, env or
  // version is another question, never answered with the last one's pick
  const answered = versionsFresh && version ? placementRead.data : undefined;
  const placement = placementFor(answered, site, env, version);
  const placementPending =
    placementRead.isLoading || placementRead.isPlaceholderData || mador !== rankOwner || needsKey !== rankNeedsKey;
  const pick = placement?.pick ?? null;
  // An admin's other choice counts while it passes every check and is not the pick (decision 15)
  const overridden = overriddenMce(mceOverride, placement);
  const placedMce = overridden ?? pick;
  const mce = placedMce ?? "";
  const selectedMce = mces.find((m) => m.name === mce);

  /** Choose an MCE of the placement: the pick drops any other choice (its reason is kept, in case). */
  const chooseMce = (value: string) => {
    where.setMceOverride(value === pick ? null : value);
    where.setReasonMissing(false);
  };

  return { mador, placementRead, placement, placementPending, pick, overridden, placedMce, mce, selectedMce, chooseMce };
}
