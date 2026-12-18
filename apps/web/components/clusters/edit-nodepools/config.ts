/**
 * A logical nodepool's one configuration in a line (ADR-0072, ADR-0075 point
 * 4): its configs, tuning profiles and node labels as its first NodePool has
 * them (the zone label aside: each NodePool's own), each marked when the
 * flavor locks it. A flavor's lock on one nodepool is by its position in the
 * flavor (`nodepools[1].node_labels`), and day1 holds it on each NodePool of
 * that logical nodepool (`wingman_day1.domain.edit_locks`); the configs and
 * tuning rules hold on every NodePool. Display only: the YAML view edits them.
 */

import type { FlavorLocks } from "@/components/clusters/create/flavor-locks";
import { tuningNames } from "@/lib/tuning-profiles";
import { ZONE_LABEL } from "@/lib/zone-labels";
import type { Entry } from "./model";

export type ChipKind = "config" | "tuning" | "label";

export interface ConfigChip {
  kind: ChipKind;
  /** The value as the file holds it: a config's or a profile's name, a label as `key=value` (`key` for an empty value). */
  text: string;
  locked: boolean;
}

/** What the flavor locks on one logical nodepool. */
export interface PoolLocks {
  configs: boolean;
  tuning: boolean;
  labels: boolean;
  policy: boolean;
}

const NO_LOCKS: PoolLocks = { configs: false, tuning: false, labels: false, policy: false };

const isMap = (value: unknown): value is Entry => typeof value === "object" && value !== null && !Array.isArray(value);

/** The flavor's locks on its nodepool at `position` (`-1`: a nodepool the flavor does not declare, which only the rules cover). */
export function poolLocks(locks: FlavorLocks | null, position: number): PoolLocks {
  if (!locks) return NO_LOCKS;
  const at = (key: string) => position >= 0 && locks.values.has(`nodepools[${position}].${key}`);
  return { configs: locks.rule !== null || at("configs"), tuning: locks.tuning !== null, labels: at("node_labels"), policy: at("scale_down_policy") };
}

const labelText = ([key, value]: [string, unknown]) => (value === "" || value === null || value === undefined ? key : `${key}=${String(value)}`);

/** The configuration of `entry` (a logical nodepool's first NodePool) as chips: configs, then tuning profiles, then node labels. */
export function configChips(entry: Entry | undefined, locks: PoolLocks): ConfigChip[] {
  if (!entry) return [];
  const configs = Array.isArray(entry.configs)
    ? entry.configs.flatMap((c: unknown) => (isMap(c) && typeof c.name === "string" && c.name ? [c.name] : []))
    : [];
  const labels = isMap(entry.nodeLabels) ? Object.entries(entry.nodeLabels).filter(([key]) => key !== ZONE_LABEL).map(labelText) : [];
  return [
    ...configs.map((text): ConfigChip => ({ kind: "config", text, locked: locks.configs })),
    ...tuningNames(entry.tuningConfig).map((text): ConfigChip => ({ kind: "tuning", text, locked: locks.tuning })),
    ...labels.map((text): ConfigChip => ({ kind: "label", text, locked: locks.labels })),
  ];
}
