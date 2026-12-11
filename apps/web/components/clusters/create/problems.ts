/**
 * The create form's problems: its own checks before the request (owners,
 * image mirrors, NodePool names, config entries), and day1's problems put at
 * the fields they are about (flavors v2 §2). Day1 checks all of it again, and
 * every problem it returns is still shown, at its field when the form has
 * that field.
 */

import type { FormValues } from "@/components/clusters/dynamic-variable-form";
import { configProblems } from "@/components/machine-configs/config-list-editor";
import { asEntries, entryProblems } from "@/lib/machine-configs";
import { isTuningPath } from "@/lib/tuning-profiles";
import { IMAGE_MIRRORS, asMirrorEntries, isMirrorInput, mirrorEntryProblems, noMirrorsProblem } from "@/lib/image-mirrors";
import { SUFFIX_INPUT, formNameProblems } from "@/lib/nodepool-names";
import type { MachineConfigs, TemplateField } from "@/types";
import type { FlavorLocks } from "./flavor-locks";
import { CONFIGS, NODEPOOLS, OWNER_INPUTS, isConfigsPath, isMap, nodepoolConfigsPath } from "./form-paths";

// ── Checks before the request ─────────────────────────────────────────────────

const OWNER = /^[0-9]{1,10}$/;

/** Why day1 would refuse this owner (ADR-0028); `null` when it is fine or still empty (required is checked apart). */
function ownerProblem(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const text = String(value);
  if (OWNER.test(text)) return null;
  if (/^[0-9]+$/.test(text)) return `At most 10 digits (this is ${text.length})`;
  return "Digits 0-9 only, like 1234";
}

/** Each editable owner's problem, by path, as the form shows it while typing. */
export function ownerProblems(form: FormValues, schema: TemplateField[], locks: FlavorLocks): Record<string, string> {
  const found: Record<string, string> = {};
  for (const owner of OWNER_INPUTS) {
    if (!schema.some((f) => f.name === owner) || locks.values.has(owner)) continue;
    const problem = ownerProblem(form[owner]);
    if (problem) found[owner] = problem;
  }
  return found;
}

/**
 * What stops the review before day1 is asked, one line each: an owner that is
 * not a number, a NodePool name day1 would refuse (a bad suffix, too long, a
 * clash; `zonesOf` gives a nodepool spread over zones its NodePools, ADR-0072),
 * a config entry the catalogue says day1 would refuse (no hardware
 * type, an unknown name, the same entry twice). A locked list is the
 * flavor's: day1 alone judges it.
 */
export function flavorProblems(
  form: FormValues,
  schema: TemplateField[],
  locks: FlavorLocks,
  catalog: MachineConfigs | undefined,
  label: (path: string) => string,
  zonesOf?: (pool: Record<string, unknown>) => string[] | null
): string[] {
  const lines = Object.entries(ownerProblems(form, schema, locks)).map(([path, p]) => `${label(path)}: ${p}`);
  // The image mirrors (ADR-0063): a preset's entries as typed, and never dropping the MCE's for none
  if (!locks.values.has(IMAGE_MIRRORS)) {
    for (const p of mirrorEntryProblems(asMirrorEntries(form[IMAGE_MIRRORS]))) lines.push(`Image mirrors › Entry ${(p.entry ?? 0) + 1}: ${p.message}`);
  }
  const none = noMirrorsProblem(form);
  if (none) lines.push(`Image mirrors: ${none}`);
  const pools = form[NODEPOOLS];
  if (!Array.isArray(pools)) return lines;
  // Each NodePool's name, <InfraEnv>[-<suffix>], the cluster's only one (ADR-0071)
  for (const [i, p] of Object.entries(formNameProblems(pools, zonesOf))) lines.push(`${label(`${NODEPOOLS}[${i}].${SUFFIX_INPUT}`)}: ${p}`);
  pools.forEach((pool, i) => {
    const path = nodepoolConfigsPath(i);
    if (!isMap(pool) || !Array.isArray(pool[CONFIGS]) || locks.values.has(path)) return;
    const entries = asEntries(pool[CONFIGS]);
    entryProblems(entries, catalog).forEach((problems, j) => {
      const name = entries[j]?.name || "new entry";
      for (const problem of problems) lines.push(`${label(path)} › ${name}: ${problem}`);
    });
  });
  return lines;
}

// ── Day1's problems, placed at their fields ───────────────────────────────────

/** `<path>: <message>`, the shape of each of day1's problems (§2); a node label key may sit in `[...]`. */
const PROBLEM = /^([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\[[^\]\s]*\])*):\s+([\s\S]*)$/;

export interface PlacedProblems {
  /** By field path: the message alone when it is about the field, the whole line when about a part of it. */
  byField: Record<string, string[]>;
  /** A config list's problems by entry index (`nodepools[1].configs[0]: ...`). */
  byEntry: Record<string, Record<number, string[]>>;
  /** The lines no field of the form is about, for the list above the submit button. */
  rest: string[];
  /** How many lines went to a field. */
  placed: number;
}

/**
 * Put each of day1's problems at the field it starts with: the longest field
 * path the problem's path begins with. `nodepool[0]: ...` (a file key),
 * `nodepools[*].configs: ...` and `nodepools[2].replicas: ...` on a form with
 * two nodepools stay in `rest`: no field of the form is about them.
 */
export function placeProblems(lines: string[], fields: ReadonlySet<string>): PlacedProblems {
  const placed: PlacedProblems = { byField: {}, byEntry: {}, rest: [], placed: 0 };
  for (const line of lines) {
    const match = PROBLEM.exec(line);
    const token = match?.[1] ?? "";
    const cuts = [token.length, ...[...token.matchAll(/[.[]/g)].map((m) => m.index).reverse()];
    const field = match ? cuts.map((cut) => token.slice(0, cut)).find((prefix) => fields.has(prefix)) : undefined;
    // An item of a list the form does not draw (`nodepools[2]` of two) is not about the list's field
    const item =
      field !== undefined && !isConfigsPath(field) && !isTuningPath(field) && !isMirrorInput(field) && /^\[(\d+|\*)\]/.test(token.slice(field.length));
    if (!match || !field || item) {
      placed.rest.push(line);
      continue;
    }
    placed.placed += 1;
    if (field === token) {
      (placed.byField[field] ??= []).push(match[2]);
      continue;
    }
    if (isConfigsPath(field)) {
      const entries = configProblems([line], field);
      const [index] = Object.keys(entries);
      if (index !== undefined) {
        const byIndex = (placed.byEntry[field] ??= {});
        (byIndex[Number(index)] ??= []).push(...entries[Number(index)]);
        continue;
      }
    }
    (placed.byField[field] ??= []).push(line);
  }
  return placed;
}
