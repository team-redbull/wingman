/** The pure logic of an authoring write's review: its planned files, names and confirmations. */

import { inlineYaml } from "@/lib/values";
import type { PlannedFile } from "@/components/addons/file-preview";
import type { AuthoringPlan, PlannedFileChange } from "@/types/day2";

export function plannedFile(file: PlannedFileChange): PlannedFile {
  const action: PlannedFile["action"] = file.action === "create" ? "create" : file.action === "delete" ? "delete" : "update";
  return { action, path: file.path, before: file.previous ?? undefined, after: file.content ?? undefined };
}

/** A value as the changes table shows it; absent is a dash. */
export function shown(value: unknown): string {
  return value === null || value === undefined ? "—" : inlineYaml(value);
}

/** A name for a destination id in a plan: its impact's or adoption's name, else the id. */
export function nameIn(plan: AuthoringPlan, id: string): string {
  return plan.impact?.find((i) => i.cluster === id)?.name ?? plan.adopted.find((a) => a.cluster === id)?.name ?? id;
}

/** Destinations by name, as a list to read; a name two of them share is given as their ids, so the user sees which is which. */
export function namesIn(plan: AuthoringPlan, ids: string[]): string {
  const given = ids.map((id) => nameIn(plan, id));
  const shared = (name: string) => given.indexOf(name) !== given.lastIndexOf(name);
  return ids.map((id, i) => (shared(given[i]) ? id : given[i])).join(", ");
}

/** What the user has to acknowledge before the MR opens: the orphans, and every other app that changes. */
export interface Acknowledgements {
  /** Ids whose Application goes (impact `removed`). */
  removed: string[];
  /** Every other id of `needs_confirmation`. */
  changed: string[];
}

export function acknowledgementsOf(plan: AuthoringPlan): Acknowledgements {
  const removedIds = new Set((plan.impact ?? []).filter((i) => i.effect === "removed").map((i) => i.cluster));
  return {
    removed: plan.needs_confirmation.filter((id) => removedIds.has(id)),
    changed: plan.needs_confirmation.filter((id) => !removedIds.has(id)),
  };
}
